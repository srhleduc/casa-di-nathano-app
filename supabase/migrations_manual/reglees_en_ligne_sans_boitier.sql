-- « Réglées en ligne » SANS boîtier ESP32 (ex. Riec avant l'arrivée du boîtier).
--
-- Interrupteur propre à l'écran « Réglées en ligne » : le bouton « 💰 Réglée en
-- ligne » et l'onglet apparaissent, mais l'envoi à SumUp reste manuel (l'équipe
-- tape la commande dans SumUp en fin de service, puis valide « Saisie dans SumUp »).
-- À JOUER APRÈS caisse_deja_reglees.sql.

alter table restaurants add column if not exists reglees_en_ligne_enabled boolean not null default false;

-- La fonction accepte désormais l'un OU l'autre interrupteur.
create or replace function caisse_mettre_de_cote(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
  v_order orders%rowtype;
begin
  if v_rid is null or not coalesce((select caisse_hid_enabled or reglees_en_ligne_enabled from restaurants where id = v_rid), false) then
    return jsonb_build_object('erreur', 'desactive');
  end if;
  select * into v_order from orders where id = p_order_id and restaurant_id = v_rid for update;
  if not found then return jsonb_build_object('erreur', 'commande_introuvable'); end if;
  if not v_order.paid_online then return jsonb_build_object('erreur', 'pas_payee_en_ligne'); end if;
  update orders set register_deferred_at = now() where id = p_order_id;
  return jsonb_build_object('ok', true);
end
$fn$;

-- Activation pour Riec (sans boîtier pour l'instant) :
update restaurants set reglees_en_ligne_enabled = true where id = 'riec';

notify pgrst, 'reload schema';
