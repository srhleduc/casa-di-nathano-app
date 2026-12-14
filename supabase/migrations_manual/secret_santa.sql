-- =====================================================================
-- SECRET SANTA — tirage au sort entre salariés des deux pizzerias.
--
-- - secret_santa_participants : la liste des participants (commune aux deux
--                               établissements). Modifiable par la Direction
--                               tant qu'aucun tirage n'a eu lieu.
-- - secret_santa_draws        : giver_id offre un cadeau à receiver_id.
--                               receiver_id est UNIQUE → aucun doublon possible,
--                               même si deux personnes tirent en même temps.
--
-- Le tirage passe uniquement par des fonctions (security definer) : la table
-- des tirages n'est PAS lisible directement, pour que personne ne puisse
-- voir qui offre à qui en fouillant l'API. Chacun ne voit que son propre
-- résultat, quand il tourne la roue.
--
-- Règles du tirage (secret_santa_draw) :
--  - on ne tombe jamais sur soi-même ;
--  - on ne tombe jamais sur quelqu'un déjà tiré par un autre ;
--  - on évite l'impasse du dernier tireur (il ne resterait que lui) ;
--  - si on retourne la roue, on retombe sur la même personne.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- Nécessite is_manager() (déjà utilisée par les autres tables).
-- =====================================================================

create table if not exists secret_santa_participants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 40),
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create unique index if not exists secret_santa_participants_name
  on secret_santa_participants (lower(btrim(name)));

create table if not exists secret_santa_draws (
  giver_id uuid primary key references secret_santa_participants (id) on delete cascade,
  receiver_id uuid not null unique references secret_santa_participants (id) on delete cascade,
  drawn_at timestamptz not null default now(),
  check (giver_id <> receiver_id)
);

alter table secret_santa_participants enable row level security;
alter table secret_santa_draws enable row level security;

-- Participants : lisibles par tous les comptes connectés ; écriture uniquement
-- via les fonctions ci-dessous. Tirages : aucune policy → inaccessibles en
-- direct (seules les fonctions security definer y touchent).
drop policy if exists "secret_santa_participants_select" on secret_santa_participants;
create policy "secret_santa_participants_select" on secret_santa_participants
  for select to authenticated using (true);

-- Liste des participants + a-t-il déjà tiré ? (sans révéler qui il a tiré)
create or replace function secret_santa_status()
returns table (id uuid, name text, has_drawn boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, exists (select 1 from secret_santa_draws d where d.giver_id = p.id)
  from secret_santa_participants p
  order by p.position, p.name
$$;

-- Tirage : renvoie { id, name } de la personne à qui p_giver offre un cadeau.
create or replace function secret_santa_draw(p_giver uuid)
returns table (id uuid, name text)
language plpgsql security definer set search_path = public as $$
declare
  v_receiver uuid;
  v_total integer;
  v_remaining_givers integer;
begin
  -- Un seul tirage à la fois : évite que deux téléphones tirent la même
  -- personne au même instant.
  perform pg_advisory_xact_lock(hashtext('secret_santa_draw'));

  if not exists (select 1 from secret_santa_participants p where p.id = p_giver) then
    raise exception 'Participant inconnu';
  end if;

  select d.receiver_id into v_receiver from secret_santa_draws d where d.giver_id = p_giver;

  if v_receiver is null then
    select count(*) into v_total from secret_santa_participants;
    if v_total < 3 then
      raise exception 'Il faut au moins 3 participants';
    end if;

    -- Personnes qui n'ont pas encore tiré (hors celui qui tire maintenant).
    select count(*) into v_remaining_givers
    from secret_santa_participants p
    where p.id <> p_giver
      and not exists (select 1 from secret_santa_draws d where d.giver_id = p.id);

    -- Candidats : pas soi-même, pas déjà tiré par quelqu'un. On écarte le
    -- candidat qui laisserait un dernier tireur sans autre choix que lui-même.
    select c.id into v_receiver
    from secret_santa_participants c
    where c.id <> p_giver
      and not exists (select 1 from secret_santa_draws d where d.receiver_id = c.id)
      -- Impasse : s'il ne reste qu'un tireur x et que x est le seul destinataire
      -- libre après ce choix, on refuse (x ne pourrait tirer que lui-même).
      and not (
        v_remaining_givers = 1
        and not exists (
          select 1 from secret_santa_participants r
          where r.id <> c.id
            and not exists (select 1 from secret_santa_draws d where d.receiver_id = r.id)
            and r.id not in (
              select g.id from secret_santa_participants g
              where g.id <> p_giver
                and not exists (select 1 from secret_santa_draws d where d.giver_id = g.id)
            )
        )
      )
    order by random()
    limit 1;

    if v_receiver is null then
      raise exception 'Tirage impossible : la liste des participants a changé. Prévenir la Direction.';
    end if;

    insert into secret_santa_draws (giver_id, receiver_id) values (p_giver, v_receiver);
  end if;

  return query select p.id, p.name from secret_santa_participants p where p.id = v_receiver;
end;
$$;

-- Direction uniquement : gestion des participants (impossible une fois le
-- tirage commencé, pour ne pas fausser les tirages déjà faits).
create or replace function secret_santa_add_participant(p_name text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'Réservé à la Direction'; end if;
  if exists (select 1 from secret_santa_draws) then
    raise exception 'Le tirage a déjà commencé : réinitialiser d''abord';
  end if;
  insert into secret_santa_participants (name, position)
  values (btrim(p_name), coalesce((select max(position) + 1 from secret_santa_participants), 0));
end;
$$;

create or replace function secret_santa_remove_participant(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'Réservé à la Direction'; end if;
  if exists (select 1 from secret_santa_draws) then
    raise exception 'Le tirage a déjà commencé : réinitialiser d''abord';
  end if;
  delete from secret_santa_participants where id = p_id;
end;
$$;

-- Direction uniquement : efface tous les tirages (tout le monde pourra
-- retirer). Les participants sont conservés.
create or replace function secret_santa_reset()
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'Réservé à la Direction'; end if;
  delete from secret_santa_draws where true;
end;
$$;

revoke all on function secret_santa_status() from public, anon;
revoke all on function secret_santa_draw(uuid) from public, anon;
revoke all on function secret_santa_add_participant(text) from public, anon;
revoke all on function secret_santa_remove_participant(uuid) from public, anon;
revoke all on function secret_santa_reset() from public, anon;
grant execute on function secret_santa_status() to authenticated;
grant execute on function secret_santa_draw(uuid) to authenticated;
grant execute on function secret_santa_add_participant(text) to authenticated;
grant execute on function secret_santa_remove_participant(uuid) to authenticated;
grant execute on function secret_santa_reset() to authenticated;

-- Les 10 participants (prénoms tels que donnés par Sarah). La Direction peut
-- en ajouter/retirer depuis l'écran tant que le tirage n'a pas commencé.
insert into secret_santa_participants (name, position)
select v.name, v.position
from (values ('Nathan', 0), ('Stanislas', 1), ('Killian', 2), ('Louis', 3), ('Lucie', 4),
             ('Loane', 5), ('Malvy', 6), ('Sarah', 7), ('Cali', 8), ('Waya', 9)) as v(name, position)
where not exists (select 1 from secret_santa_participants);

notify pgrst, 'reload schema';
