-- =====================================================================
-- MÉNAGE / HYGIÈNE — relevés de températures (froid), avec photo du
-- thermomètre.
--
-- - temperature_points   : les points de contrôle à relever (ex. « Boîtes de
--                          transport — départ »), par établissement, avec une
--                          température maximale (seuil d'alerte). Modifiable
--                          par la Direction (ajout, renommage, ordre, seuil,
--                          masquage).
-- - temperature_readings : un relevé = une température + la photo du
--                          thermomètre + qui l'a faite + quand. Plusieurs
--                          relevés par jour possibles pour un même point.
--
-- Rétention : les relevés (et leur photo) sont conservés 90 jours. La purge
-- est faite par l'app à l'ouverture de la vignette — voir
-- purgeOldTemperatureReadings() dans lib/data.js — car supprimer un fichier en
-- SQL direct sur storage.objects le laisserait orphelin dans le stockage.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- Nécessite cleaning.sql (fonctions my_restaurant_id() / is_manager() déjà
-- utilisées par les autres tables).
-- =====================================================================

create table if not exists temperature_points (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  label text not null,
  -- Température maximale acceptée (°C) : au-dessus, le relevé est signalé.
  max_temp numeric(4,1) not null default 4,
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists temperature_points_restaurant
  on temperature_points (restaurant_id, position);

create table if not exists temperature_readings (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  point_id uuid not null references temperature_points (id) on delete cascade,
  staff_id uuid references staff (id) on delete set null,
  -- Prénom/nom copié au moment du relevé : reste lisible même si le salarié
  -- est renommé ou désactivé ensuite.
  staff_name text not null,
  value numeric(4,1) not null check (value between -50 and 50),
  -- Seuil en vigueur au moment du relevé : un relevé ancien ne change pas de
  -- couleur si la Direction modifie le seuil ensuite.
  max_temp numeric(4,1) not null,
  note text,
  photo_path text not null,
  taken_at timestamptz not null default now()
);

create index if not exists temperature_readings_restaurant_date
  on temperature_readings (restaurant_id, taken_at desc);

alter table temperature_points enable row level security;
alter table temperature_readings enable row level security;

drop policy if exists "temperature_points_select" on temperature_points;
drop policy if exists "temperature_points_write" on temperature_points;
create policy "temperature_points_select" on temperature_points for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "temperature_points_write" on temperature_points for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

drop policy if exists "temperature_readings_select" on temperature_readings;
drop policy if exists "temperature_readings_write" on temperature_readings;
create policy "temperature_readings_select" on temperature_readings for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "temperature_readings_write" on temperature_readings for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

do $$
begin
  alter publication supabase_realtime add table temperature_points;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table temperature_readings;
exception when duplicate_object then null;
end $$;

-- Bucket des photos de thermomètre (public en lecture comme les autres
-- buckets de l'app ; les noms de fichiers sont aléatoires et non devinables).
insert into storage.buckets (id, name, public)
values ('temperature-photos', 'temperature-photos', true)
on conflict (id) do nothing;

drop policy if exists "temperature_photos_public_read" on storage.objects;
drop policy if exists "temperature_photos_authenticated_insert" on storage.objects;
drop policy if exists "temperature_photos_authenticated_delete" on storage.objects;

create policy "temperature_photos_public_read"
  on storage.objects for select
  to public
  using (bucket_id = 'temperature-photos');

create policy "temperature_photos_authenticated_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'temperature-photos');

create policy "temperature_photos_authenticated_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'temperature-photos');

-- Points de départ : les boîtes de transport sur la liaison Riec ↔ Quimperlé,
-- au départ et à l'arrivée, dans chaque établissement. Seuil 4 °C par défaut
-- (modifiable par la Direction dans l'app).
insert into temperature_points (restaurant_id, label, max_temp, position)
select r.id, p.label, 4, p.position
from restaurants r
cross join (values ('Boîtes de transport — départ', 0), ('Boîtes de transport — arrivée', 1)) as p(label, position)
where not exists (select 1 from temperature_points t where t.restaurant_id = r.id);

notify pgrst, 'reload schema';
