-- =====================================================================
-- MODULE MÉNAGE — checklist quotidienne du ménage, validée par photo.
--
-- - cleaning_tasks  : liste des tâches par établissement, modifiable par la
--                     Direction (ajout, renommage, ordre, masquage).
-- - cleaning_photos : une ligne par photo prise. Une tâche est « validée
--                     aujourd'hui » dès qu'elle a au moins une photo du jour
--                     (la remise à zéro quotidienne est donc automatique :
--                     aucune tâche planifiée à prévoir). Plusieurs photos
--                     possibles pour une même tâche (plusieurs angles de vue).
--                     Chaque photo garde le salarié qui l'a prise.
--
-- Rétention : les photos sont conservées 7 jours. La purge (fichier du bucket
-- + ligne) est faite par l'app à l'ouverture de l'écran Ménage — voir
-- purgeOldCleaningPhotos() dans lib/data.js — car supprimer un fichier en SQL
-- direct sur storage.objects laisserait le fichier orphelin dans le stockage.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- =====================================================================

create table if not exists cleaning_tasks (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  label text not null,
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists cleaning_tasks_restaurant
  on cleaning_tasks (restaurant_id, position);

create table if not exists cleaning_photos (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  task_id uuid not null references cleaning_tasks (id) on delete cascade,
  staff_id uuid references staff (id) on delete set null,
  -- Prénom/nom copié au moment de la photo : reste lisible même si le salarié
  -- est renommé ou désactivé ensuite.
  staff_name text not null,
  photo_path text not null,
  taken_at timestamptz not null default now()
);

create index if not exists cleaning_photos_restaurant_date
  on cleaning_photos (restaurant_id, taken_at desc);

alter table cleaning_tasks enable row level security;
alter table cleaning_photos enable row level security;

-- Même modèle que les autres tables propres à un restaurant : le compte du
-- restaurant et la Direction (managers) peuvent lire et écrire.
drop policy if exists "cleaning_tasks_select" on cleaning_tasks;
drop policy if exists "cleaning_tasks_write" on cleaning_tasks;
create policy "cleaning_tasks_select" on cleaning_tasks for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "cleaning_tasks_write" on cleaning_tasks for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

drop policy if exists "cleaning_photos_select" on cleaning_photos;
drop policy if exists "cleaning_photos_write" on cleaning_photos;
create policy "cleaning_photos_select" on cleaning_photos for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "cleaning_photos_write" on cleaning_photos for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

do $$
begin
  alter publication supabase_realtime add table cleaning_tasks;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table cleaning_photos;
exception when duplicate_object then null;
end $$;

-- Bucket des photos de ménage (public en lecture comme les autres buckets de
-- l'app ; les noms de fichiers sont aléatoires et non devinables).
insert into storage.buckets (id, name, public)
values ('cleaning-photos', 'cleaning-photos', true)
on conflict (id) do nothing;

drop policy if exists "cleaning_photos_public_read" on storage.objects;
drop policy if exists "cleaning_photos_authenticated_insert" on storage.objects;
drop policy if exists "cleaning_photos_authenticated_delete" on storage.objects;

create policy "cleaning_photos_public_read"
  on storage.objects for select
  to public
  using (bucket_id = 'cleaning-photos');

create policy "cleaning_photos_authenticated_insert"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'cleaning-photos');

create policy "cleaning_photos_authenticated_delete"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'cleaning-photos');

notify pgrst, 'reload schema';
