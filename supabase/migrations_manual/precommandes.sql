-- Précommandes clients (/commande) — commander pour un AUTRE jour que
-- aujourd'hui, avec paiement en ligne (Stripe) ou sur place au retrait.
--
-- Principe : on réutilise le mécanisme existant des commandes programmées
-- (orders.scheduled_for / scheduled_time, déjà utilisé par l'équipe) :
--   * la commande est créée tout de suite, avec la date et l'heure de retrait ;
--   * elle apparaît dans « Commandes programmées » côté équipe, puis sur les
--     écrans de service dès minuit le jour J (voir isOrderScheduledLater) ;
--   * le nettoyage nocturne ne supprime pas les commandes dont scheduled_for
--     est dans le futur ;
--   * aucun créneau four n'est réservé (slot_allocations vide), comme pour une
--     commande programmée par l'équipe : les créneaux n'existent que pour le
--     jour courant.
--   * PAS de numéro à emporter (takeaway_number reste NULL) : le compteur
--     repart à zéro chaque nuit, un numéro attribué aujourd'hui pourrait donc
--     faire doublon le jour du retrait. Le client est identifié par son nom et
--     son téléphone ; l'appli n'affiche un N° que lorsqu'il existe.
--
-- À JOUER MANUELLEMENT dans l'éditeur SQL Supabase, après relecture, APRÈS
-- stripe_payment_holds.sql (on y étend finalize_payment_hold).
-- Aucun effet tant que l'appli n'envoie pas de précommande : le click &
-- collect actuel reste strictement identique.

-- ------------------------------------------------- validate_preorder_slot --
-- Renvoie NULL si le jour et l'heure de retrait sont valables, sinon le message
-- à montrer au client. Même règles que l'écran de choix : jour futur (demain
-- au plus tôt, 14 jours maximum), jour ouvert d'après takeaway_hours, pas de
-- fermeture globale (service_exceptions 'off' sans service_number), heure
-- comprise dans une fenêtre d'ouverture midi ou soir.
-- « Aujourd'hui » = date de Paris (le serveur Postgres est en UTC).
create or replace function validate_preorder_slot(p_date date, p_time text)
returns text
language plpgsql
stable
set search_path = public
as $func$
declare
  v_rid text := my_restaurant_id();
  v_today date := (now() at time zone 'Europe/Paris')::date;
  v_h takeaway_hours%rowtype;
  v_t time;
  v_mode text;
begin
  if p_date is null or p_time is null or btrim(p_time) = '' then
    return 'Jour ou heure de retrait manquant.';
  end if;
  if p_date <= v_today then
    return 'Une précommande se fait pour un jour à venir (à partir de demain).';
  end if;
  if p_date > v_today + 14 then
    return 'Les précommandes sont ouvertes jusqu''à 14 jours à l''avance.';
  end if;

  begin
    v_t := p_time::time;
  exception when others then
    return 'Heure de retrait invalide.';
  end;

  -- Fermeture globale : l'exception la plus étroite gagne, « off » l'emporte à égalité.
  select e.mode into v_mode
  from service_exceptions e
  where e.restaurant_id = v_rid
    and e.service_number is null
    and e.date_start <= p_date and p_date <= e.date_end
  order by (e.date_end - e.date_start) asc, (case when e.mode = 'off' then 0 else 1 end) asc
  limit 1;
  if v_mode = 'off' then
    return 'Le restaurant est fermé ce jour-là.';
  end if;

  select * into v_h
  from takeaway_hours
  where restaurant_id = v_rid and weekday = extract(dow from p_date)::int;
  if not found then
    return 'Le restaurant est fermé ce jour-là.';
  end if;

  if (v_h.midi_open is not null and v_h.midi_close is not null and v_t between v_h.midi_open and v_h.midi_close)
     or (v_h.soir_open is not null and v_h.soir_close is not null and v_t between v_h.soir_open and v_h.soir_close) then
    return null;
  end if;

  if v_h.midi_open is null and v_h.soir_open is null then
    return 'Le restaurant est fermé ce jour-là.';
  end if;
  return 'Cette heure de retrait n''est pas dans nos horaires d''ouverture.';
end;
$func$;

grant execute on function validate_preorder_slot(date, text) to authenticated;

-- ------------------------------------------------ create_takeaway_preorder --
-- Copie de create_takeaway_order (version voucher_by_phone.sql : bon téléphone,
-- engagement client, points fidélité) avec : date + heure de retrait, aucun
-- créneau four, pas de numéro à emporter. Rejette un jour/heure invalide
-- (le navigateur n'est jamais cru sur parole).
create or replace function create_takeaway_preorder(
  p_items jsonb,
  p_service_type text,
  p_name text,
  p_pizza_count integer,
  p_total numeric,
  p_customer_phone text,
  p_cgv_text_snapshot text,
  p_cgv_version text,
  p_ip_address text,
  p_user_agent text,
  p_scheduled_for date,
  p_scheduled_time text
)
returns table (order_id uuid, takeaway_number integer)
language plpgsql
set search_path = public
as $func$
declare
  v_rid text := my_restaurant_id();
  v_order_id uuid;
  v_total numeric := coalesce(p_total, 0);
  v_v record;
  v_err text;
begin
  v_err := validate_preorder_slot(p_scheduled_for, p_scheduled_time);
  if v_err is not null then
    raise exception 'Précommande impossible : %', v_err;
  end if;

  select * into v_v from claim_phone_voucher(p_customer_phone, v_total);
  if v_v.voucher_id is not null then
    v_total := v_total - v_v.applied;
  end if;

  insert into orders (
    restaurant_id, items, service_type, name, slot_allocations,
    pizza_count, total, status, takeaway_number,
    scheduled_for, scheduled_time,
    voucher_code, voucher_amount, voucher_note
  )
  values (
    v_rid, p_items, p_service_type, p_name, '[]'::jsonb,
    coalesce(p_pizza_count, 0), v_total, 'attente', null,
    p_scheduled_for, left(btrim(p_scheduled_time), 5),
    v_v.voucher_code, v_v.applied, v_v.voucher_note
  )
  returning id into v_order_id;

  insert into order_commitments (
    order_id, restaurant_id, customer_phone, customer_name, commitment_accepted, commitment_accepted_at,
    cgv_text_snapshot, cgv_version, ip_address, user_agent, order_status
  )
  values (
    v_order_id, v_rid, p_customer_phone,
    case when nullif(trim(p_name), '') is null or trim(p_name) = 'Commande en ligne' then null else left(trim(p_name), 120) end,
    true, now(),
    p_cgv_text_snapshot, p_cgv_version, p_ip_address, p_user_agent, 'pending'
  );

  -- Jamais bloquant : une erreur côté fidélité ne doit pas faire échouer la commande.
  begin
    perform award_loyalty_points(p_customer_phone, v_total, v_order_id, 'click_and_collect', v_rid);
  exception when others then
    null;
  end;

  order_id := v_order_id;
  takeaway_number := null;
  return next;
end;
$func$;

grant execute on function create_takeaway_preorder(
  jsonb, text, text, integer, numeric, text, text, text, text, text, date, text
) to authenticated;

-- --------------------------------------------------- finalize_payment_hold --
-- Identique à stripe_payment_holds.sql, avec une branche en plus : un hold
-- « takeaway » dont le payload contient p_scheduled_for est une précommande
-- payée en ligne → create_takeaway_preorder. Tout le reste est inchangé
-- (idempotence, remboursement automatique si la commande ne peut pas être
-- créée, commande marquée « payée » pour l'équipe).
create or replace function finalize_payment_hold(p_hold_id uuid, p_payment_intent text)
returns table (ok boolean, out_order_id uuid, out_takeaway_number integer, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  h payment_holds%rowtype;
  v_order uuid;
  v_num integer;
  pl jsonb;
begin
  select * into h from payment_holds where id = p_hold_id for update;
  if not found then
    return query select false, null::uuid, null::integer, 'Réservation introuvable'::text;
    return;
  end if;

  if h.status = 'paid' then
    return query select true, h.order_id, h.takeaway_number, null::text;
    return;
  end if;
  if h.status in ('refunded', 'failed') then
    return query select false, null::uuid, null::integer, coalesce(h.failure_reason, 'Réservation annulée')::text;
    return;
  end if;

  -- Hold « paid » AVANT la création : il ne doit pas se compter lui-même
  -- dans la capacité du créneau (trigger check_slot_capacity).
  update payment_holds
    set status = 'paid', stripe_payment_intent = coalesce(p_payment_intent, stripe_payment_intent)
    where id = h.id;

  -- Rejoue l'identité du compte restaurant pour my_restaurant_id() / auth.uid().
  perform set_config(
    'request.jwt.claims',
    json_build_object('sub', h.auth_uid::text, 'role', 'authenticated')::text,
    true
  );
  perform set_config('request.jwt.claim.sub', h.auth_uid::text, true);

  pl := h.payload;
  begin
    if h.kind = 'takeaway' and nullif(pl->>'p_scheduled_for', '') is not null then
      select r.order_id, r.takeaway_number into v_order, v_num
      from create_takeaway_preorder(
        pl->'p_items', pl->>'p_service_type', pl->>'p_name',
        (pl->>'p_pizza_count')::integer, (pl->>'p_total')::numeric, pl->>'p_customer_phone',
        pl->>'p_cgv_text_snapshot', pl->>'p_cgv_version', pl->>'p_ip_address', pl->>'p_user_agent',
        (pl->>'p_scheduled_for')::date, pl->>'p_scheduled_time'
      ) r;
    elsif h.kind = 'takeaway' then
      select r.order_id, r.takeaway_number into v_order, v_num
      from create_takeaway_order(
        pl->'p_items', pl->>'p_service_type', pl->>'p_name', pl->'p_slot_allocations',
        (pl->>'p_pizza_count')::integer, (pl->>'p_total')::numeric, pl->>'p_customer_phone',
        pl->>'p_cgv_text_snapshot', pl->>'p_cgv_version', pl->>'p_ip_address', pl->>'p_user_agent'
      ) r;
    else
      select r.order_id, r.takeaway_number into v_order, v_num
      from create_delivery_order(
        pl->'p_items', pl->>'p_service_type', pl->>'p_name', pl->'p_slot_allocations',
        (pl->>'p_pizza_count')::integer, (pl->>'p_subtotal')::numeric, pl->>'p_customer_phone',
        pl->>'p_delivery_address', pl->>'p_delivery_postal_code', pl->>'p_delivery_city',
        nullif(pl->>'p_delivery_lat', '')::double precision, nullif(pl->>'p_delivery_lng', '')::double precision,
        pl->>'p_delivery_instructions', pl->>'p_cgv_text_snapshot', pl->>'p_cgv_version',
        pl->>'p_ip_address', pl->>'p_user_agent', pl->>'p_delivery_citycode', pl->>'p_delivery_wave'
      ) r;
    end if;
  exception when others then
    update payment_holds set status = 'failed', failure_reason = left(sqlerrm, 300) where id = h.id;
    return query select false, null::uuid, null::integer, left(sqlerrm, 300)::text;
    return;
  end;

  -- Commande payée en ligne : l'équipe la voit déjà réglée.
  update orders set paid = true where id = v_order;
  update payment_holds set order_id = v_order, takeaway_number = v_num where id = h.id;
  return query select true, v_order, v_num, null::text;
end;
$$;

revoke all on function finalize_payment_hold(uuid, text) from public, anon, authenticated;
grant execute on function finalize_payment_hold(uuid, text) to service_role;

notify pgrst, 'reload schema';
