-- Paiement en ligne Stripe — réservation temporaire de créneau (« hold »).
--
-- Principe : quand le client clique sur « Payer en ligne », on ne crée PAS la
-- commande. On enregistre une réservation temporaire (payment_holds) qui
-- bloque le nombre de pizzas du créneau pendant 5 minutes. La vraie commande
-- n'est créée que lorsque Stripe confirme le paiement (webhook), via les
-- fonctions existantes create_takeaway_order / create_delivery_order : mêmes
-- règles (créneau, bon de réduction, points fidélité, départ de livraison),
-- et rien n'arrive en cuisine tant que ce n'est pas payé.
--
-- Le calcul de capacité d'un créneau (trigger check_slot_capacity) compte donc
-- les commandes actives ET les holds encore valides.
--
-- À JOUER MANUELLEMENT dans l'éditeur SQL Supabase, après relecture.
-- Aucun effet tant que l'appli ne crée pas de hold : le click & collect
-- actuel (paiement sur place) reste strictement identique.

-- ------------------------------------------------------------------ table --
create table if not exists payment_holds (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  -- Compte Supabase du restaurant qui a passé la commande (jamais son jeton) :
  -- sert à rejouer my_restaurant_id() au moment de créer la commande.
  auth_uid uuid not null,
  kind text not null check (kind in ('takeaway', 'delivery')),
  -- Arguments exacts de la fonction de création (clés p_*), figés au clic.
  payload jsonb not null,
  slot_allocations jsonb not null default '[]'::jsonb,
  amount_cents integer not null check (amount_cents > 0),
  stripe_session_id text unique,
  stripe_payment_intent text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'expired', 'failed', 'refunded')),
  failure_reason text,
  order_id uuid,
  takeaway_number integer,
  customer_email text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists payment_holds_active_idx
  on payment_holds (restaurant_id, status, expires_at);

-- Aucune policy : la table n'est lisible/écrivable que via la clé service_role
-- (routes serveur) et les fonctions security definer ci-dessous.
alter table payment_holds enable row level security;

-- ------------------------------------------------------ capacité (trigger) --
-- Même fonction que slot_capacity_guard.sql, avec deux ajouts :
--   * un verrou par restaurant pour éviter que deux paiements simultanés
--     prennent la dernière place ;
--   * les holds « pending » non expirés comptent dans le remplissage.
create or replace function check_slot_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  alloc jsonb;
  v_slot_id uuid;
  v_qty integer;
  v_capacity integer;
  v_other_used integer;
  v_hold_used integer;
  by_slot jsonb := '{}'::jsonb;
  k text;
begin
  if new.is_test then
    return new;
  end if;
  if new.slot_allocations is null or jsonb_array_length(new.slot_allocations) = 0 then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext('slots:' || new.restaurant_id));

  for alloc in select * from jsonb_array_elements(new.slot_allocations)
  loop
    k := alloc->>'slotId';
    if k is null then
      raise exception 'Créneau invalide : allocation sans slotId';
    end if;
    by_slot := jsonb_set(
      by_slot, array[k],
      to_jsonb(coalesce((by_slot->>k)::integer, 0) + coalesce((alloc->>'qty')::integer, 0))
    );
  end loop;

  for k, v_qty in select * from jsonb_each_text(by_slot)
  loop
    begin
      v_slot_id := k::uuid;
    exception when invalid_text_representation then
      raise exception 'Créneau invalide : identifiant % illisible', k;
    end;

    select capacity into v_capacity
    from slots
    where id = v_slot_id and restaurant_id = new.restaurant_id;

    if not found then
      raise exception 'Ce créneau n''existe plus (il a peut-être été régénéré) — merci de recharger la page et de choisir à nouveau un horaire.';
    end if;

    select coalesce(sum((a->>'qty')::integer), 0) into v_other_used
    from orders o, jsonb_array_elements(o.slot_allocations) a
    where o.restaurant_id = new.restaurant_id
      and o.status <> 'servie'
      and not o.is_test
      and o.id <> new.id
      and (a->>'slotId') = v_slot_id::text;

    select coalesce(sum((a->>'qty')::integer), 0) into v_hold_used
    from payment_holds h, jsonb_array_elements(h.slot_allocations) a
    where h.restaurant_id = new.restaurant_id
      and h.status = 'pending'
      and h.expires_at > now()
      and (a->>'slotId') = v_slot_id::text;

    if (coalesce(v_other_used, 0) + coalesce(v_hold_used, 0) + v_qty) > v_capacity
       and not coalesce(new.slot_forced, false) then
      raise exception 'Créneau complet (% pizza(s) déjà prévues sur % places) — confirmation de forçage requise.',
        coalesce(v_other_used, 0) + coalesce(v_hold_used, 0), v_capacity;
    end if;
  end loop;

  return new;
end;
$$;

-- ------------------------------------------------------- create_payment_hold --
-- Appelée par la route serveur (service_role) : vérifie la capacité puis pose
-- le hold, dans la même transaction (verrou par restaurant).
create or replace function create_payment_hold(
  p_restaurant_id text,
  p_auth_uid uuid,
  p_kind text,
  p_payload jsonb,
  p_slot_allocations jsonb,
  p_amount_cents integer,
  p_customer_email text default null,
  p_minutes integer default 5
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  alloc jsonb;
  v_slot_id uuid;
  v_capacity integer;
  v_used integer;
  v_hold_used integer;
  v_qty integer;
  v_id uuid;
  by_slot jsonb := '{}'::jsonb;
  k text;
begin
  perform pg_advisory_xact_lock(hashtext('slots:' || p_restaurant_id));

  for alloc in select * from jsonb_array_elements(coalesce(p_slot_allocations, '[]'::jsonb))
  loop
    k := alloc->>'slotId';
    if k is null then
      raise exception 'Créneau invalide : allocation sans slotId';
    end if;
    by_slot := jsonb_set(
      by_slot, array[k],
      to_jsonb(coalesce((by_slot->>k)::integer, 0) + coalesce((alloc->>'qty')::integer, 0))
    );
  end loop;

  for k, v_qty in select * from jsonb_each_text(by_slot)
  loop
    v_slot_id := k::uuid;
    select capacity into v_capacity
    from slots where id = v_slot_id and restaurant_id = p_restaurant_id;
    if not found then
      raise exception 'Ce créneau n''existe plus — merci de recharger la page et de choisir à nouveau un horaire.';
    end if;

    select coalesce(sum((a->>'qty')::integer), 0) into v_used
    from orders o, jsonb_array_elements(o.slot_allocations) a
    where o.restaurant_id = p_restaurant_id and o.status <> 'servie' and not o.is_test
      and (a->>'slotId') = v_slot_id::text;

    select coalesce(sum((a->>'qty')::integer), 0) into v_hold_used
    from payment_holds h, jsonb_array_elements(h.slot_allocations) a
    where h.restaurant_id = p_restaurant_id and h.status = 'pending' and h.expires_at > now()
      and (a->>'slotId') = v_slot_id::text;

    if (v_used + v_hold_used + v_qty) > v_capacity then
      raise exception 'Créneau complet — merci de choisir un autre horaire.';
    end if;
  end loop;

  insert into payment_holds (
    restaurant_id, auth_uid, kind, payload, slot_allocations, amount_cents,
    customer_email, expires_at
  )
  values (
    p_restaurant_id, p_auth_uid, p_kind, p_payload, coalesce(p_slot_allocations, '[]'::jsonb),
    p_amount_cents, p_customer_email, now() + make_interval(mins => greatest(coalesce(p_minutes, 5), 1))
  )
  returning id into v_id;

  return v_id;
end;
$$;

-- --------------------------------------------------- finalize_payment_hold --
-- Appelée par le webhook Stripe (service_role) une fois le paiement confirmé.
-- Idempotente : un webhook rejoué ne crée pas une 2e commande.
-- Si la commande ne peut plus être créée (créneau repris après expiration du
-- hold, départ de livraison complet…), renvoie ok = false : la route serveur
-- rembourse alors automatiquement le client.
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
    if h.kind = 'takeaway' then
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

revoke all on function create_payment_hold(text, uuid, text, jsonb, jsonb, integer, text, integer) from public, anon, authenticated;
revoke all on function finalize_payment_hold(uuid, text) from public, anon, authenticated;
grant execute on function create_payment_hold(text, uuid, text, jsonb, jsonb, integer, text, integer) to service_role;
grant execute on function finalize_payment_hold(uuid, text) to service_role;
