-- Interrupteurs du paiement en ligne (Direction) : un interrupteur GÉNÉRAL (les
-- deux établissements) et un interrupteur PAR établissement.
-- Le paiement en ligne n'est proposé au client que si les deux sont activés
-- (et que Stripe est configuré côté serveur).
--
-- Par défaut : général = activé, chaque établissement = DÉSACTIVÉ (à activer
-- explicitement dans Direction → Paiement en ligne). Aucun effet visible pour
-- les clients tant que rien n'est activé.

create table if not exists online_payment_settings (
  -- 'global' ou l'identifiant d'un établissement (restaurants.id)
  scope text primary key,
  enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into online_payment_settings (scope, enabled) values ('global', true)
on conflict (scope) do nothing;

insert into online_payment_settings (scope, enabled)
select id, false from restaurants
on conflict (scope) do nothing;

alter table online_payment_settings enable row level security;

drop policy if exists "online_payment_settings_read" on online_payment_settings;
create policy "online_payment_settings_read" on online_payment_settings for select to authenticated
  using (scope = 'global' or scope = my_restaurant_id() or is_manager());

drop policy if exists "online_payment_settings_manager_write" on online_payment_settings;
create policy "online_payment_settings_manager_write" on online_payment_settings for all to authenticated
  using (is_manager()) with check (is_manager());

-- Vrai si le paiement en ligne est autorisé pour l'établissement du compte
-- connecté : général activé ET établissement activé.
create or replace function online_payment_enabled()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select enabled from online_payment_settings where scope = 'global'), false)
     and coalesce((select enabled from online_payment_settings where scope = my_restaurant_id()), false)
$$;

grant execute on function online_payment_enabled() to authenticated;
