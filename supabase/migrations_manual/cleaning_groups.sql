-- Ménage : regroupement des tâches en tuiles (ex. « Frigo » → porte, intérieur…).
-- À exécuter après cleaning.sql (idempotent : relançable).
-- Les tâches sans groupe restent visibles dans une tuile « Autres ».

create table if not exists cleaning_groups (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  label text not null,
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists cleaning_groups_restaurant
  on cleaning_groups (restaurant_id, position);

alter table cleaning_tasks
  add column if not exists group_id uuid references cleaning_groups (id) on delete set null;

alter table cleaning_groups enable row level security;

drop policy if exists "cleaning_groups_select" on cleaning_groups;
drop policy if exists "cleaning_groups_write" on cleaning_groups;
create policy "cleaning_groups_select" on cleaning_groups for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "cleaning_groups_write" on cleaning_groups for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

alter publication supabase_realtime add table cleaning_groups;

notify pgrst, 'reload schema';
