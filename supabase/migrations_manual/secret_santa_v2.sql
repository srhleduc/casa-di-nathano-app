-- =====================================================================
-- SECRET SANTA v2 — nombre de tirages par personne + tirage pré-calculé.
-- À exécuter APRÈS secret_santa.sql (idempotent : relançable).
--
-- - secret_santa_participants.draws_allowed : nombre de cadeaux que la
--   personne offre (1 par défaut ; Nathan en a 2).
-- - secret_santa_draws : une ligne par (giver_id, slot). `revealed` = la
--   personne a déjà tourné la roue pour ce tirage.
-- - Le tirage complet est calculé au premier passage sur la roue
--   (secret_santa_generate), en conservant les tirages déjà faits :
--     · personne ne tombe sur soi-même ;
--     · quelqu'un qui offre 2 cadeaux tombe sur 2 personnes différentes ;
--     · chaque participant reçoit 1 cadeau ; quand il y a plus de cadeaux que
--       de participants (ex. 12 pour 11), les cadeaux en plus vont à des
--       personnes différentes, tirées au hasard (jamais 3 pour la même).
-- =====================================================================

alter table secret_santa_participants
  add column if not exists draws_allowed integer not null default 1 check (draws_allowed between 1 and 3);

-- Table des tirages : ajout de `slot` et `revealed`, les tirages existants
-- sont conservés (slot 1, déjà révélés).
alter table secret_santa_draws add column if not exists slot integer not null default 1 check (slot between 1 and 3);
alter table secret_santa_draws add column if not exists revealed boolean not null default true;
alter table secret_santa_draws alter column revealed set default false;

alter table secret_santa_draws drop constraint if exists secret_santa_draws_pkey;
alter table secret_santa_draws drop constraint if exists secret_santa_draws_receiver_id_key;
alter table secret_santa_draws add primary key (giver_id, slot);
create unique index if not exists secret_santa_draws_giver_receiver on secret_santa_draws (giver_id, receiver_id);

-- Nouveaux participants / réglages.
insert into secret_santa_participants (name, position)
select 'Chann', coalesce((select max(position) + 1 from secret_santa_participants), 0)
where not exists (select 1 from secret_santa_participants where lower(btrim(name)) = 'chann');

update secret_santa_participants set draws_allowed = 2 where lower(btrim(name)) = 'nathan';

-- Statut : liste + nombre de tirages offerts / déjà révélés.
drop function if exists secret_santa_status();
create function secret_santa_status()
returns table (id uuid, name text, draws_allowed integer, drawn_count integer)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.draws_allowed,
         (select count(*)::int from secret_santa_draws d where d.giver_id = p.id and d.revealed)
  from secret_santa_participants p
  order by p.position, p.name
$$;

-- Calcule les tirages manquants (sans toucher à ceux qui existent déjà).
create or replace function secret_santa_generate()
returns void language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
  v_k integer;
  v_m integer;
  v_givers uuid[];
  v_slots integer[];
  v_pool uuid[];
  v_extra uuid[];
  v_try integer;
  v_ok boolean := false;
  i integer;
  v_len integer;
begin
  select count(*), coalesce(sum(draws_allowed), 0) into v_n, v_k from secret_santa_participants;
  if v_n < 3 then
    raise exception 'Il faut au moins 3 participants';
  end if;
  select count(*) into v_m from secret_santa_draws;
  if v_m >= v_k then return; end if;

  -- Places de tireur restantes (une par cadeau pas encore attribué).
  select array_agg(p.id order by p.position, p.id, gs), array_agg(gs order by p.position, p.id, gs)
  into v_givers, v_slots
  from secret_santa_participants p, generate_series(1, p.draws_allowed) as gs
  where not exists (select 1 from secret_santa_draws d where d.giver_id = p.id and d.slot = gs);
  v_len := coalesce(array_length(v_givers, 1), 0);

  for v_try in 1..20000 loop
    -- Cadeaux en plus (k - n) : personnes différentes, au hasard.
    select coalesce(array_agg(x.id), '{}') into v_extra
    from (select id from secret_santa_participants order by random() limit v_k - v_n) x;

    -- Réserve de destinataires restants : 1 + (cadeau en plus) - déjà reçus.
    select array_agg(x order by random()) into v_pool
    from (
      select p.id as x
      from secret_santa_participants p,
           generate_series(1, greatest(
             1 + (case when p.id = any (v_extra) then 1 else 0 end)
               - (select count(*)::int from secret_santa_draws d where d.receiver_id = p.id), 0)) as g
    ) s;

    if coalesce(array_length(v_pool, 1), 0) <> v_len then
      continue;
    end if;

    v_ok := true;
    for i in 1..v_len loop
      -- jamais soi-même
      if v_pool[i] = v_givers[i] then v_ok := false; exit; end if;
      -- jamais deux fois la même personne pour un même tireur
      if exists (select 1 from secret_santa_draws d where d.giver_id = v_givers[i] and d.receiver_id = v_pool[i]) then v_ok := false; exit; end if;
      if i > 1 and v_givers[i] = v_givers[i - 1] and v_pool[i] = v_pool[i - 1] then v_ok := false; exit; end if;
    end loop;
    exit when v_ok;
  end loop;

  if not v_ok then
    raise exception 'Tirage impossible. Prévenir la Direction.';
  end if;

  insert into secret_santa_draws (giver_id, slot, receiver_id, revealed)
  select v_givers[g], v_slots[g], v_pool[g], false from generate_series(1, v_len) g;
end;
$$;

-- Tirage : renvoie la personne du tirage n°p_slot de p_giver. Même résultat
-- si on retourne la roue.
drop function if exists secret_santa_draw(uuid);
create or replace function secret_santa_draw(p_giver uuid, p_slot integer default 1)
returns table (id uuid, name text)
language plpgsql security definer set search_path = public as $$
declare
  v_allowed integer;
  v_receiver uuid;
begin
  perform pg_advisory_xact_lock(hashtext('secret_santa_draw'));

  select p.draws_allowed into v_allowed from secret_santa_participants p where p.id = p_giver;
  if v_allowed is null then raise exception 'Participant inconnu'; end if;
  if p_slot < 1 or p_slot > v_allowed then raise exception 'Tirage non autorisé'; end if;

  perform secret_santa_generate();

  update secret_santa_draws d set revealed = true
  where d.giver_id = p_giver and d.slot = p_slot
  returning d.receiver_id into v_receiver;
  if v_receiver is null then raise exception 'Tirage introuvable. Prévenir la Direction.'; end if;

  return query select p.id, p.name from secret_santa_participants p where p.id = v_receiver;
end;
$$;

revoke all on function secret_santa_status() from public, anon;
revoke all on function secret_santa_generate() from public, anon, authenticated;
revoke all on function secret_santa_draw(uuid, integer) from public, anon;
grant execute on function secret_santa_status() to authenticated;
grant execute on function secret_santa_draw(uuid, integer) to authenticated;

notify pgrst, 'reload schema';
