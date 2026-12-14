-- Commandes RÉGLÉES EN LIGNE (Stripe) et caisse SumUp.
--
-- Une commande payée en ligne est déjà réglée : pendant le service, le pizzaiolo
-- ne doit pas la voir parmi celles à encaisser. Il appuie sur « 💰 Réglée en ligne »
-- (à la place de « € Envoyer sur SumUp ») : la commande disparaît des écrans
-- équipe et attend sur l'écran « Réglées en ligne ». En fin de service, l'équipe
-- les envoie une par une à SumUp (même verrou « Encaissée »), pour que la
-- comptabilité soit complète dans le logiciel de caisse.
--
-- 100 % ADDITIF et INACTIF par défaut (rien n'apparaît tant que
-- restaurants.caisse_hid_enabled vaut false). À JOUER dans l'éditeur SQL
-- Supabase de Casa, APRÈS caisse_hid.sql et stripe_payment_holds.sql.

-- 1) Distinguer « payée en ligne » de « payée à la main » (paid = true dans les
--    deux cas). Marqué automatiquement par un déclencheur sur payment_holds,
--    sans toucher à la fonction Stripe existante.
alter table orders add column if not exists paid_online boolean not null default false;
-- Mise de côté pour la fin de service (null = pas mise de côté).
alter table orders add column if not exists register_deferred_at timestamptz;

create or replace function mark_order_paid_online()
returns trigger
language plpgsql security definer set search_path = public
as $fn$
begin
  if new.order_id is not null and new.status = 'paid' then
    update orders set paid_online = true where id = new.order_id;
  end if;
  return new;
end
$fn$;

drop trigger if exists payment_holds_mark_paid_online on payment_holds;
create trigger payment_holds_mark_paid_online
  after insert or update of order_id, status on payment_holds
  for each row execute function mark_order_paid_online();

-- Rattrapage : commandes déjà payées en ligne avant cette migration.
update orders o set paid_online = true
  from payment_holds h
 where h.order_id = o.id and h.status = 'paid' and o.paid_online = false;

-- 2) « Réglée en ligne » : met la commande de côté (jamais d'envoi en caisse ici).
create or replace function caisse_mettre_de_cote(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
  v_order orders%rowtype;
begin
  if v_rid is null or not coalesce((select caisse_hid_enabled from restaurants where id = v_rid), false) then
    return jsonb_build_object('erreur', 'desactive');
  end if;
  select * into v_order from orders where id = p_order_id and restaurant_id = v_rid for update;
  if not found then return jsonb_build_object('erreur', 'commande_introuvable'); end if;
  if not v_order.paid_online then return jsonb_build_object('erreur', 'pas_payee_en_ligne'); end if;
  update orders set register_deferred_at = now() where id = p_order_id;
  return jsonb_build_object('ok', true);
end
$fn$;

-- 3) « Remettre sur les écrans » : annule la mise de côté.
create or replace function caisse_remettre_ecrans(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
begin
  if v_rid is null then return jsonb_build_object('erreur', 'desactive'); end if;
  update orders set register_deferred_at = null
   where id = p_order_id and restaurant_id = v_rid and sent_to_register_at is null;
  return jsonb_build_object('ok', true);
end
$fn$;

grant execute on function caisse_mettre_de_cote(uuid), caisse_remettre_ecrans(uuid) to authenticated;
revoke execute on function caisse_mettre_de_cote(uuid), caisse_remettre_ecrans(uuid) from anon, public;

notify pgrst, 'reload schema';
