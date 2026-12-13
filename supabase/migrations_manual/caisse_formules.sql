-- Envoi en caisse : formules et suppléments (complète caisse_hid.sql).
--
-- 1) Une ligne de FORMULE (ex. « Formule du midi ») ne se tape pas avec le code
--    du produit normal : dans SumUp, le Coca d'une formule est un autre produit
--    (0,00 €) que le Coca à 2,50 €. Table caisse_codes_formule = code « formule »
--    d'un produit.
-- 2) Un SUPPLÉMENT se tape d'après son MONTANT (tous les suppléments à 2 € = la
--    même case SumUp). Table caisse_codes_prix = code par montant. Sert pour les
--    suppléments ajoutés sur une pizza (« modifiers ») et pour les suppléments de
--    formule (+1,50 € boisson, +0,70 € glace…).
--
-- Additif : deux nouvelles tables et le remplacement de la fonction
-- caisse_envoyer (mêmes entrées/sorties, mêmes erreurs). Les envois sans formule
-- ni supplément se comportent exactement comme avant.
-- À jouer UNE SEULE FOIS dans l'éditeur SQL de Supabase (projet casa-di-nathano).

create table if not exists caisse_codes_formule (
  restaurant_id text not null references restaurants (id),
  item_id text not null,
  code text not null check (code ~ '^[0-9]{1,20}$'),
  primary key (restaurant_id, item_id)
);
alter table caisse_codes_formule enable row level security;
create policy "caisse_codes_formule_select" on caisse_codes_formule for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "caisse_codes_formule_write" on caisse_codes_formule for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

create table if not exists caisse_codes_prix (
  restaurant_id text not null references restaurants (id),
  prix numeric(8,2) not null check (prix > 0),
  code text not null check (code ~ '^[0-9]{1,20}$'),
  primary key (restaurant_id, prix)
);
alter table caisse_codes_prix enable row level security;
create policy "caisse_codes_prix_select" on caisse_codes_prix for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "caisse_codes_prix_write" on caisse_codes_prix for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

revoke all on caisse_codes_formule, caisse_codes_prix from anon;

-- Envoi d'une commande : même contrat que dans caisse_hid.sql
-- ({"ok":true} ou {"erreur": desactive | commande_introuvable | verrou |
-- codes_manquants (+ articles) | aucun_boitier}).
create or replace function caisse_envoyer(p_order_id uuid, p_force boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
  v_order orders%rowtype;
  v_state caisse_state%rowtype;
  v_items jsonb := '[]'::jsonb;
  v_missing jsonb := '[]'::jsonb;
  v_device uuid;
  it jsonb;
  m jsonb;
  f formulas%rowtype;
  v_found boolean;
  v_note text;
  v_name text;
  v_qty int;
  v_price numeric;
  v_sup numeric;
  v_code text;
begin
  if v_rid is null or not coalesce((select caisse_hid_enabled from restaurants where id = v_rid), false) then
    return jsonb_build_object('erreur', 'desactive');
  end if;

  select * into v_order from orders where id = p_order_id and restaurant_id = v_rid for update;
  if not found then return jsonb_build_object('erreur', 'commande_introuvable'); end if;

  insert into caisse_state (restaurant_id) values (v_rid) on conflict do nothing;
  select * into v_state from caisse_state where restaurant_id = v_rid for update;

  if v_state.locked_order_id is not null and v_state.locked_order_id <> p_order_id then
    return jsonb_build_object('erreur', 'verrou', 'commande_en_caisse', v_state.locked_order_id);
  end if;

  for it in select * from jsonb_array_elements(v_order.items) loop
    v_qty := greatest(coalesce((it->>'qty')::int, 1), 1);
    v_price := coalesce((it->>'price')::numeric, 0);
    v_note := coalesce(it->>'note', '');
    v_name := coalesce(it->>'name', it->>'id');

    -- Ligne de formule ? (la note commence par le nom d'une formule)
    v_found := false;
    if v_note <> '' then
      select * into f from formulas where v_note like name || '%' order by length(name) desc limit 1;
      v_found := found;
    end if;

    if v_found then
      -- Plat principal de la formule : prix >= prix de la formule ; l'excédent
      -- est un supplément. Autres lignes : le prix de la ligne EST le supplément.
      v_sup := case when v_price >= f.price then v_price - f.price else v_price end;
      select code into v_code from caisse_codes_formule where restaurant_id = v_rid and item_id = it->>'id';
      if v_code is not null then
        v_items := v_items || jsonb_build_array(jsonb_build_object('code', v_code, 'quantity', v_qty));
      elsif v_sup = 0 then
        v_missing := v_missing || to_jsonb(v_name || ' (formule)');
      end if;
      if v_sup > 0 then
        select code into v_code from caisse_codes_prix where restaurant_id = v_rid and prix = v_sup;
        if v_code is null then
          v_missing := v_missing || to_jsonb('Supplément ' || to_char(v_sup, 'FM990.00') || ' €');
        else
          v_items := v_items || jsonb_build_array(jsonb_build_object('code', v_code, 'quantity', v_qty));
        end if;
      end if;
    else
      select code into v_code from caisse_codes where restaurant_id = v_rid and item_id = it->>'id';
      if v_code is null then
        v_missing := v_missing || to_jsonb(v_name);
      else
        v_items := v_items || jsonb_build_array(jsonb_build_object('code', v_code, 'quantity', v_qty));
      end if;
    end if;

    -- Suppléments ajoutés sur le produit (pizza personnalisée) : un code par montant.
    if jsonb_typeof(it->'modifiers') = 'array' then
      for m in select * from jsonb_array_elements(it->'modifiers') loop
        v_sup := coalesce((m->>'price')::numeric, 0);
        if v_sup > 0 then
          select code into v_code from caisse_codes_prix where restaurant_id = v_rid and prix = v_sup;
          if v_code is null then
            v_missing := v_missing || to_jsonb('Supplément ' || to_char(v_sup, 'FM990.00') || ' €');
          else
            v_items := v_items || jsonb_build_array(jsonb_build_object('code', v_code, 'quantity', v_qty));
          end if;
        end if;
      end loop;
    end if;
  end loop;

  if jsonb_array_length(v_missing) > 0 then
    return jsonb_build_object('erreur', 'codes_manquants', 'articles', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements(v_missing) x));
  end if;

  select id into v_device from caisse_appareils where restaurant_id = v_rid order by created_at limit 1;
  if v_device is null then return jsonb_build_object('erreur', 'aucun_boitier'); end if;

  insert into caisse_commandes (appareil_id, restaurant_id, order_id, items)
  values (v_device, v_rid, p_order_id, v_items);

  update orders set sent_to_register_at = now(), register_send_count = register_send_count + 1 where id = p_order_id;
  update caisse_state set locked_order_id = p_order_id, locked_at = now() where restaurant_id = v_rid;

  return jsonb_build_object('ok', true);
end
$fn$;

grant execute on function caisse_envoyer(uuid, boolean) to authenticated;
revoke execute on function caisse_envoyer(uuid, boolean) from anon, public;

notify pgrst, 'reload schema';
