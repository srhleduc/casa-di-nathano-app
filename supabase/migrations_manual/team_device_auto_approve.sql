-- Interrupteur « Accepter automatiquement les nouveaux appareils » (espace Direction).
--
-- Quand il est ACTIVÉ, un appareil jamais vu qui saisit le bon code équipe est
-- approuvé tout de suite (plus de bandeau rose à valider). La Direction l'active
-- le temps qu'un nouvel employé se connecte, puis le désactive. Désactivé par
-- défaut. Les appareils bloqués ou refusés restent bloqués dans tous les cas.
--
-- Rejouable (if not exists / or replace), sauf la policy : la supprimer avant.

create table if not exists team_device_settings (
  id int primary key default 1 check (id = 1),
  auto_approve boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into team_device_settings (id) values (1) on conflict (id) do nothing;

alter table team_device_settings enable row level security;

-- Direction seulement. Le compte équipe passe par request_team_device_approval.
drop policy if exists "team_device_settings_manager" on team_device_settings;
create policy "team_device_settings_manager" on team_device_settings
  for all to authenticated
  using (is_manager())
  with check (is_manager());

revoke all on team_device_settings from public, anon, authenticated;
grant select, insert, update on team_device_settings to authenticated;

-- Même fonction que team_device_approval.sql, avec un seul changement : si
-- l'interrupteur est activé, la demande d'un appareil jamais vu est créée
-- directement « approved ».
create or replace function request_team_device_approval(p_device_id text, p_user_agent text default null)
returns text
language plpgsql
security definer set search_path = public
as $$
declare
  did text := left(p_device_id, 64);
  rid text := my_restaurant_id();
  auto boolean := coalesce((select auto_approve from team_device_settings where id = 1), false);
begin
  if did is null or rid is null then
    return 'approved';
  end if;
  if team_device_status(did) = 'unknown' then
    insert into team_device_requests (device_id, status, restaurant_id, user_agent, decided_at)
    values (did, case when auto then 'approved' else 'pending' end, rid, left(p_user_agent, 500),
            case when auto then now() else null end)
    on conflict (device_id) do nothing;
  end if;
  return team_device_status(did);
end;
$$;

revoke all on function request_team_device_approval(text, text) from public, anon;
grant execute on function request_team_device_approval(text, text) to authenticated;
