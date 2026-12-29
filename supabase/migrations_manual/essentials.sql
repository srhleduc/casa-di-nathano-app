-- =====================================================================
-- LES ESSENTIELS OBLIGATOIRES — affiches (images) et PDF à garder sous la
-- main, par établissement. L'équipe consulte ; la Direction ajoute,
-- renomme et supprime.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- =====================================================================

create table if not exists essential_documents (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  title text not null,
  file_path text not null,
  mime_type text not null,
  created_at timestamptz not null default now()
);

create index if not exists essential_documents_restaurant
  on essential_documents (restaurant_id, created_at);

alter table essential_documents enable row level security;

drop policy if exists "essential_documents_select" on essential_documents;
drop policy if exists "essential_documents_write" on essential_documents;
create policy "essential_documents_select" on essential_documents for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "essential_documents_write" on essential_documents for all to authenticated
  using (is_manager()) with check (is_manager());

do $$
begin
  alter publication supabase_realtime add table essential_documents;
exception when duplicate_object then null;
end $$;

-- Bucket public en lecture (comme les autres), limité aux images et PDF, 20 Mo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('essential-documents', 'essential-documents', true, 20971520,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

drop policy if exists "essential_documents_public_read" on storage.objects;
drop policy if exists "essential_documents_manager_insert" on storage.objects;
drop policy if exists "essential_documents_manager_delete" on storage.objects;

create policy "essential_documents_public_read"
  on storage.objects for select to public
  using (bucket_id = 'essential-documents');
create policy "essential_documents_manager_insert"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'essential-documents' and is_manager());
create policy "essential_documents_manager_delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'essential-documents' and is_manager());

notify pgrst, 'reload schema';
