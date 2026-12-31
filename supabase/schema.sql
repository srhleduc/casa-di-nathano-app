-- =====================================================================
-- Casa Di Nathano — schéma Supabase
-- À exécuter une fois dans Supabase → SQL Editor (project SQL, pas psql)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  items jsonb not null default '[]'::jsonb,
  service_type text not null,
  name text not null default 'Client borne',
  slot_allocations jsonb not null default '[]'::jsonb,
  pizza_count integer not null default 0,
  total numeric(10, 2) not null default 0,
  status text not null default 'attente',
  apero_status text,
  scheduled_for date,
  scheduled_time text,
  prep_served boolean not null default false,
  is_test boolean not null default false,
  oven_done_at timestamptz,
  finition_done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists orders_created_at_idx on orders (created_at);
create index if not exists orders_status_idx on orders (status);
create index if not exists orders_scheduled_for_idx on orders (scheduled_for);
-- Migrations pour une base déjà créée avant l'ajout de ces colonnes (sans effet si elles existent déjà) :
alter table orders add column if not exists prep_served boolean not null default false;
alter table orders add column if not exists is_test boolean not null default false;
alter table orders add column if not exists oven_done_at timestamptz;
alter table orders add column if not exists finition_done_at timestamptz;

create table if not exists slots (
  id uuid primary key default gen_random_uuid(),
  label text not null unique,
  capacity integer not null default 0
);

create table if not exists ruptures (
  item_id text primary key
);

create table if not exists dessert_stock (
  key text primary key,
  qty integer not null default 0
);
insert into dessert_stock (key, qty) values
  ('pannacotta', 0),
  ('tiramisu_cafe', 0),
  ('tiramisu_speculoos', 0),
  ('paris_palerme', 0)
on conflict (key) do nothing;

-- Table historique, remplacée par menu_items ci-dessous (tout le menu, y compris les
-- produits de base, est maintenant éditable depuis Logistique → Menu). Conservée telle
-- quelle en base (non utilisée par l'app) pour ne rien supprimer sans le demander.
create table if not exists custom_menu_items (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  price numeric(10, 2) not null default 0,
  cat text not null,
  ingredients jsonb,
  photo_url text,
  created_at timestamptz not null default now()
);

-- Le menu complet (anciennement codé en dur dans lib/menu.js) : pizzas, antipasti,
-- salades, suppléments, "sans", boissons, bières, vins, cocktails, desserts. Les ids des
-- produits d'origine sont des slugs stables (ex. "pizza-margherita-di-napoli") pour rester
-- compatibles avec les références déjà stockées dans `ruptures.item_id`.
create table if not exists menu_items (
  id text primary key,
  name text not null,
  price numeric(10, 2) not null default 0,
  cat text not null,
  ingredients jsonb,
  photo_url text,
  created_at timestamptz not null default now()
);

create table if not exists table_plan (
  id integer primary key default 1 check (id = 1),
  default_layout jsonb not null default '{"interieur":[],"exterieur":[],"mangedebout":[]}'::jsonb,
  current_layout jsonb not null default '{"interieur":[],"exterieur":[],"mangedebout":[]}'::jsonb
);
insert into table_plan (id) values (1) on conflict (id) do nothing;

create table if not exists team_config (
  id integer primary key default 1 check (id = 1),
  pin text not null default '0505'
);
insert into team_config (id) values (1) on conflict (id) do nothing;

-- Décompte de pâtons du soir (optionnel — total = 0 signifie "pas de limite
-- configurée", les pizzas restent illimitées tant que l'équipe n'a rien saisi).
create table if not exists pizza_stock (
  id integer primary key default 1 check (id = 1),
  total integer not null default 0,
  safety_margin integer not null default 0
);
insert into pizza_stock (id) values (1) on conflict (id) do nothing;

-- Mode test équipe : quand activé, les commandes créées côté équipe sont marquées
-- is_test (voir orders) — exclues des totaux caisse et des stocks, supprimées quand
-- le mode test est désactivé.
create table if not exists test_mode (
  id integer primary key default 1 check (id = 1),
  enabled boolean not null default false
);
insert into test_mode (id) values (1) on conflict (id) do nothing;

-- ---------------------------------------------------------------------
-- Row Level Security
-- Outil interne (tablettes du restaurant, pas de comptes utilisateurs) :
-- on ouvre lecture + écriture à la clé anon sur toutes les tables.
-- La protection de l'espace équipe reste le PIN côté interface (voir
-- team_config), pas une règle RLS. Ce compromis est documenté dans le
-- README — à ne pas reproduire tel quel pour une app grand public.
-- ---------------------------------------------------------------------

alter table orders enable row level security;
alter table slots enable row level security;
alter table ruptures enable row level security;
alter table dessert_stock enable row level security;
alter table custom_menu_items enable row level security;
alter table menu_items enable row level security;
alter table table_plan enable row level security;
alter table team_config enable row level security;
alter table pizza_stock enable row level security;
alter table test_mode enable row level security;

create policy "orders_anon_all" on orders for all to anon using (true) with check (true);
create policy "slots_anon_all" on slots for all to anon using (true) with check (true);
create policy "ruptures_anon_all" on ruptures for all to anon using (true) with check (true);
create policy "dessert_stock_anon_all" on dessert_stock for all to anon using (true) with check (true);
create policy "custom_menu_items_anon_all" on custom_menu_items for all to anon using (true) with check (true);
create policy "menu_items_anon_all" on menu_items for all to anon using (true) with check (true);
create policy "table_plan_anon_all" on table_plan for all to anon using (true) with check (true);
create policy "team_config_anon_all" on team_config for all to anon using (true) with check (true);
create policy "pizza_stock_anon_all" on pizza_stock for all to anon using (true) with check (true);
create policy "test_mode_anon_all" on test_mode for all to anon using (true) with check (true);

-- ---------------------------------------------------------------------
-- Realtime — publication des changements aux clients abonnés
-- ---------------------------------------------------------------------

alter publication supabase_realtime add table orders;
alter publication supabase_realtime add table slots;
alter publication supabase_realtime add table ruptures;
alter publication supabase_realtime add table dessert_stock;
alter publication supabase_realtime add table custom_menu_items;
alter publication supabase_realtime add table menu_items;
alter publication supabase_realtime add table table_plan;
alter publication supabase_realtime add table pizza_stock;
alter publication supabase_realtime add table test_mode;

-- Ajoutées après coup (Coût de revient / Consommation / Commande
-- fournisseurs) — oubliées lors de leur création, ce qui faisait que les
-- ajouts fonctionnaient bien en base mais n'apparaissaient jamais à l'écran
-- sans recharger la page.
alter publication supabase_realtime add table ingredients;
alter publication supabase_realtime add table pizza_ingredients;
alter publication supabase_realtime add table suppliers;
alter publication supabase_realtime add table daily_sales;
alter publication supabase_realtime add table consumption_actuals;
alter publication supabase_realtime add table team_config;

-- ---------------------------------------------------------------------
-- Storage — bucket public pour les photos produits
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public)
values ('menu-photos', 'menu-photos', true)
on conflict (id) do nothing;

create policy "menu_photos_public_read"
  on storage.objects for select
  to public
  using (bucket_id = 'menu-photos');

create policy "menu_photos_anon_write"
  on storage.objects for insert
  to anon
  with check (bucket_id = 'menu-photos');

create policy "menu_photos_anon_update"
  on storage.objects for update
  to anon
  using (bucket_id = 'menu-photos');

create policy "menu_photos_anon_delete"
  on storage.objects for delete
  to anon
  using (bucket_id = 'menu-photos');

-- ---------------------------------------------------------------------
-- Remise à zéro quotidienne (cahier des charges §2.5)
-- Nécessite l'extension pg_cron : Dashboard → Database → Extensions →
-- activer "pg_cron". Ajuste le fuseau horaire du projet (Dashboard →
-- Settings → General) pour que 04:00 corresponde bien à une heure
-- creuse du restaurant.
-- ---------------------------------------------------------------------

create extension if not exists pg_cron;

select cron.schedule(
  'casa-di-nathano-daily-reset',
  '0 4 * * *',
  $$
    delete from ruptures;
    update dessert_stock set qty = 0;
    delete from slots;
    delete from orders
      where date(created_at) < current_date
        and (scheduled_for is null or scheduled_for < current_date);
  $$
);

-- Pour désactiver plus tard : select cron.unschedule('casa-di-nathano-daily-reset');
-- Note : ce job ne filtre pas par restaurant, ce qui est volontaire — une fois
-- restaurant_id ajouté (voir plus bas), il continue de remettre à zéro chaque
-- restaurant indépendamment sans qu'on ait besoin d'y toucher.

-- =====================================================================
-- MULTI-RESTAURANT — PHASE 1 (structure, additif, sans risque)
-- Casa Di Nathano (Riec) + Casa Di Luigi (Quimperlé) + espace Direction.
-- Cette phase n'ajoute que des tables et des colonnes NULLABLES : rien
-- n'est cassé pour l'app actuelle (qui ne les utilise pas encore). Le
-- passage en clé primaire restaurant_id, la contrainte NOT NULL et le
-- passage des RLS à `to authenticated` se feront ensemble à la Phase 2,
-- en même temps que la mise à jour du code de l'app — pas avant.
-- =====================================================================

create table if not exists restaurants (
  id text primary key,
  name text not null,
  city text not null,
  accent_color text
);
insert into restaurants (id, name, city) values
  ('riec', 'Casa Di Nathano', 'Riec-sur-Belon'),
  ('quimperle', 'Casa Di Luigi', 'Quimperlé')
on conflict (id) do nothing;

alter table restaurants enable row level security;
create policy "restaurants_authenticated_read" on restaurants for select to authenticated using (true);

-- Associe un compte Supabase Auth fixe (un par restaurant) à son restaurant.
create table if not exists restaurant_accounts (
  auth_uid uuid primary key references auth.users (id) on delete cascade,
  restaurant_id text not null references restaurants (id)
);
alter table restaurant_accounts enable row level security;
create policy "restaurant_accounts_self" on restaurant_accounts for select to authenticated using (auth_uid = auth.uid());

-- Comptes Direction (un par gérant), voient les deux restaurants en lecture.
create table if not exists managers (
  auth_uid uuid primary key references auth.users (id) on delete cascade,
  name text
);
alter table managers enable row level security;
create policy "managers_self" on managers for select to authenticated using (auth_uid = auth.uid());

-- Colonnes restaurant_id — nullable pour l'instant (bascule non cassante).
alter table orders add column if not exists restaurant_id text references restaurants (id);
alter table slots add column if not exists restaurant_id text references restaurants (id);
alter table ruptures add column if not exists restaurant_id text references restaurants (id);
alter table dessert_stock add column if not exists restaurant_id text references restaurants (id);
alter table table_plan add column if not exists restaurant_id text references restaurants (id);
alter table team_config add column if not exists restaurant_id text references restaurants (id);
alter table pizza_stock add column if not exists restaurant_id text references restaurants (id);
alter table test_mode add column if not exists restaurant_id text references restaurants (id);

-- Backfill : tout ce qui existe aujourd'hui appartient à Riec.
update orders set restaurant_id = 'riec' where restaurant_id is null;
update slots set restaurant_id = 'riec' where restaurant_id is null;
update ruptures set restaurant_id = 'riec' where restaurant_id is null;
update dessert_stock set restaurant_id = 'riec' where restaurant_id is null;
update table_plan set restaurant_id = 'riec' where restaurant_id is null;
update team_config set restaurant_id = 'riec' where restaurant_id is null;
update pizza_stock set restaurant_id = 'riec' where restaurant_id is null;
update test_mode set restaurant_id = 'riec' where restaurant_id is null;

-- =====================================================================
-- MULTI-RESTAURANT — PHASE 2a (additif, sans coupure)
-- Ajoute les policies `to authenticated` À CÔTÉ des anciennes policies
-- anon (pas de drop ici) : l'ancien code (anon) continue de fonctionner
-- exactement comme avant, le nouveau code (authenticated) fonctionne déjà
-- dès qu'il est déployé — aucune fenêtre de coupure entre les deux.
-- =====================================================================

-- Petites fonctions utilitaires pour ne pas répéter la sous-requête dans
-- chaque policy. security definer + search_path figé (recommandation Supabase).
create or replace function my_restaurant_id()
returns text
language sql stable security definer set search_path = public
as $$
  select restaurant_id from restaurant_accounts where auth_uid = auth.uid()
$$;

create or replace function is_manager()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from managers where auth_uid = auth.uid())
$$;

-- Tables propres à un restaurant : lecture pour son propre restaurant OU la
-- Direction (managers) ; écriture réservée à son propre restaurant.
do $$
declare
  t text;
begin
  foreach t in array array['orders', 'slots', 'ruptures', 'dessert_stock', 'table_plan', 'team_config', 'pizza_stock', 'test_mode']
  loop
    execute format('create policy "%s_select" on %I for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager())', t, t);
    execute format('create policy "%s_write" on %I for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id())', t, t);
  end loop;
end $$;

-- menu_items : catalogue partagé. Lecture et écriture ouvertes à tout compte
-- authentifié pour l'instant (le temps que l'espace Direction existe) — sera
-- resserré à la Phase 4 (écriture réservée aux managers).
create policy "menu_items_authenticated_all" on menu_items for all to authenticated using (true) with check (true);

-- Stockage des photos produits : upload aussi autorisé aux comptes authentifiés
-- (la lecture publique via l'URL du bucket n'est pas affectée par RLS).
create policy "menu_photos_authenticated_write" on storage.objects for insert to authenticated with check (bucket_id = 'menu-photos');
create policy "menu_photos_authenticated_update" on storage.objects for update to authenticated using (bucket_id = 'menu-photos');
create policy "menu_photos_authenticated_delete" on storage.objects for delete to authenticated using (bucket_id = 'menu-photos');

-- =====================================================================
-- MULTI-RESTAURANT — PHASE 2b (nettoyage — à exécuter seulement une fois
-- que le nouveau code de Riec est déployé et vérifié fonctionnel avec les
-- policies `authenticated` ci-dessus). Retire l'accès anonyme et verrouille
-- restaurant_id. Ne PAS exécuter avant d'avoir confirmé que Riec fonctionne.
-- =====================================================================

drop policy if exists "orders_anon_all" on orders;
drop policy if exists "slots_anon_all" on slots;
drop policy if exists "ruptures_anon_all" on ruptures;
drop policy if exists "dessert_stock_anon_all" on dessert_stock;
drop policy if exists "menu_items_anon_all" on menu_items;
drop policy if exists "table_plan_anon_all" on table_plan;
drop policy if exists "team_config_anon_all" on team_config;
drop policy if exists "pizza_stock_anon_all" on pizza_stock;
drop policy if exists "test_mode_anon_all" on test_mode;
drop policy if exists "menu_photos_anon_write" on storage.objects;
drop policy if exists "menu_photos_anon_update" on storage.objects;
drop policy if exists "menu_photos_anon_delete" on storage.objects;

alter table orders alter column restaurant_id set not null;
alter table slots alter column restaurant_id set not null;
alter table ruptures alter column restaurant_id set not null;
alter table dessert_stock alter column restaurant_id set not null;
alter table table_plan alter column restaurant_id set not null;
alter table team_config alter column restaurant_id set not null;
alter table pizza_stock alter column restaurant_id set not null;
alter table test_mode alter column restaurant_id set not null;

-- =====================================================================
-- MULTI-RESTAURANT — PHASE 3 (Quimperlé)
-- À exécuter une fois le nouveau code (restaurant_id au lieu de id=1,
-- onConflict composite pour slots) déployé et vérifié sur Riec.
-- =====================================================================

-- Retire l'ancienne contrainte "un seul label pour tout le monde" (retrouvée
-- dynamiquement — son nom auto-généré n'est pas garanti d'un environnement à l'autre).
do $$
declare
  c text;
begin
  select conname into c from pg_constraint
    where conrelid = 'slots'::regclass and contype = 'u' and array_length(conkey, 1) = 1;
  if c is not null then
    execute format('alter table slots drop constraint %I', c);
  end if;
end $$;

-- table_plan / team_config / pizza_stock / test_mode : la clé primaire
-- devient restaurant_id (une ligne par restaurant) au lieu de id=1 fixe.
alter table table_plan drop constraint if exists table_plan_pkey;
alter table table_plan drop column if exists id;
alter table table_plan add primary key (restaurant_id);
insert into table_plan (restaurant_id) values ('quimperle') on conflict do nothing;

alter table team_config drop constraint if exists team_config_pkey;
alter table team_config drop column if exists id;
alter table team_config add primary key (restaurant_id);
insert into team_config (restaurant_id, pin) values ('quimperle', '0505') on conflict do nothing;

alter table pizza_stock drop constraint if exists pizza_stock_pkey;
alter table pizza_stock drop column if exists id;
alter table pizza_stock add primary key (restaurant_id);
insert into pizza_stock (restaurant_id) values ('quimperle') on conflict do nothing;

alter table test_mode drop constraint if exists test_mode_pkey;
alter table test_mode drop column if exists id;
alter table test_mode add primary key (restaurant_id);
insert into test_mode (restaurant_id) values ('quimperle') on conflict do nothing;

-- =====================================================================
-- MULTI-RESTAURANT — PHASE 4 (espace Direction)
-- Resserre l'édition du menu (catalogue partagé) aux seuls comptes managers ;
-- la lecture reste ouverte à tout compte authentifié (équipe + Direction).
-- =====================================================================

drop policy if exists "menu_items_authenticated_all" on menu_items;

create policy "menu_items_select" on menu_items for select to authenticated using (true);
create policy "menu_items_write" on menu_items for insert to authenticated with check (is_manager());
create policy "menu_items_update" on menu_items for update to authenticated using (is_manager()) with check (is_manager());
create policy "menu_items_delete" on menu_items for delete to authenticated using (is_manager());

-- =====================================================================
-- NOTIFICATIONS DIRECTION — alerte "embouteillage four"
-- Notifie les comptes managers par notification push (navigateur/téléphone)
-- dès que 3 commandes ou plus attendent simultanément au four depuis plus
-- de 15 minutes, par restaurant. Déclenchée par une tâche planifiée
-- (pg_cron, toutes les minutes) qui appelle une Supabase Edge Function —
-- voir supabase/functions/oven-alert-check.
-- =====================================================================

-- Abonnements push : un manager peut avoir plusieurs appareils (téléphone,
-- ordinateur...), chacun une ligne. RLS : chacun ne voit/gère que les siens ;
-- l'edge function utilise la clé service_role et n'est donc pas concernée.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  auth_uid uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth_key text not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
create policy "push_subscriptions_own" on push_subscriptions
  for all to authenticated
  using (auth_uid = auth.uid())
  with check (auth_uid = auth.uid());

-- Mémorise, par restaurant, si l'alerte est actuellement "active" — évite de
-- notifier à nouveau chaque minute tant que l'embouteillage persiste ; se
-- réarme dès que le nombre repasse sous 3.
create table if not exists oven_alert_state (
  restaurant_id text primary key references restaurants (id),
  active boolean not null default false,
  triggered_at timestamptz
);
insert into oven_alert_state (restaurant_id)
  select id from restaurants
  on conflict do nothing;
alter table oven_alert_state enable row level security;
create policy "oven_alert_state_managers" on oven_alert_state
  for select to authenticated
  using (is_manager());

-- Déclenche la vérification toutes les minutes. La fonction est déployée
-- avec --no-verify-jwt (appel interne uniquement), donc pas de clé à stocker
-- dans le job. Adapter l'URL si le projet Supabase change un jour.
create extension if not exists pg_net;

select cron.schedule(
  'oven-alert-check',
  '* * * * *',
  $$
    select net.http_post(
      url := 'https://tvuqyrkomuwlapevgekv.functions.supabase.co/oven-alert-check'
    );
  $$
);

-- Pour désactiver plus tard : select cron.unschedule('oven-alert-check');

-- =====================================================================
-- COÛT DE REVIENT & CONSOMMATION (espace Direction)
-- =====================================================================

-- Catalogue d'ingrédients (partagé entre les deux restaurants, comme
-- menu_items) — édition réservée aux managers, lecture ouverte à tous.
create table if not exists ingredients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null, -- 'g' | 'kg' | 'ml' | 'l' | 'piece'
  cost_per_unit numeric(10, 4) not null default 0,
  created_at timestamptz not null default now()
);
alter table ingredients enable row level security;
create policy "ingredients_select" on ingredients for select to authenticated using (true);
create policy "ingredients_write" on ingredients for insert to authenticated with check (is_manager());
create policy "ingredients_update" on ingredients for update to authenticated using (is_manager()) with check (is_manager());
create policy "ingredients_delete" on ingredients for delete to authenticated using (is_manager());

-- Recette : quantité d'un ingrédient pour une pizza donnée (menu_items.id).
create table if not exists pizza_ingredients (
  id uuid primary key default gen_random_uuid(),
  menu_item_id text not null references menu_items (id) on delete cascade,
  ingredient_id uuid not null references ingredients (id) on delete cascade,
  quantity numeric(10, 3) not null default 0,
  unique (menu_item_id, ingredient_id)
);
alter table pizza_ingredients enable row level security;
create policy "pizza_ingredients_select" on pizza_ingredients for select to authenticated using (true);
create policy "pizza_ingredients_write" on pizza_ingredients for insert to authenticated with check (is_manager());
create policy "pizza_ingredients_update" on pizza_ingredients for update to authenticated using (is_manager()) with check (is_manager());
create policy "pizza_ingredients_delete" on pizza_ingredients for delete to authenticated using (is_manager());

-- Ventes journalières archivées — alimentée chaque nuit par la remise à
-- zéro (voir plus bas), AVANT que les commandes de la veille ne soient
-- supprimées. La table orders ne conserve que le jour courant ; c'est cette
-- table qui permet à la page Consommation de regarder en arrière sur une
-- période passée.
create table if not exists daily_sales (
  restaurant_id text not null references restaurants (id),
  date date not null,
  menu_item_id text not null,
  qty integer not null default 0,
  primary key (restaurant_id, date, menu_item_id)
);
alter table daily_sales enable row level security;
create policy "daily_sales_select" on daily_sales
  for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());

-- Quantités réellement utilisées, saisies par la Direction pour une
-- période donnée — sert à calculer l'écart avec la quantité théorique.
create table if not exists consumption_actuals (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  ingredient_id uuid not null references ingredients (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  qty_actual numeric(10, 3) not null default 0,
  created_at timestamptz not null default now(),
  unique (restaurant_id, ingredient_id, period_start, period_end)
);
alter table consumption_actuals enable row level security;
create policy "consumption_actuals_managers" on consumption_actuals
  for all to authenticated
  using (is_manager())
  with check (is_manager());

-- Met à jour la remise à zéro nocturne (même nom de job → remplace la
-- précédente définition) pour archiver les ventes de la veille (tous
-- produits, plus seulement les pizzas — coût de revient/consommation
-- couvrent désormais toutes les catégories) dans daily_sales avant de
-- supprimer les commandes.
select cron.schedule(
  'casa-di-nathano-daily-reset',
  '0 4 * * *',
  $$
    insert into daily_sales (restaurant_id, date, menu_item_id, qty)
    select o.restaurant_id, date(o.created_at), item->>'id', sum(coalesce((item->>'qty')::int, 1))
    from orders o, jsonb_array_elements(o.items) item
    where date(o.created_at) < current_date
      and (o.scheduled_for is null or o.scheduled_for < current_date)
      and o.is_test = false
    group by o.restaurant_id, date(o.created_at), item->>'id'
    on conflict (restaurant_id, date, menu_item_id)
      do update set qty = daily_sales.qty + excluded.qty;

    delete from ruptures;
    update dessert_stock set qty = 0;
    delete from slots;
    delete from orders
      where date(created_at) < current_date
        and (scheduled_for is null or scheduled_for < current_date);
  $$
);

-- Saisie d'un achat (quantité + prix payé) au lieu d'un coût par unité déjà
-- calculé — colonnes purement pour pré-remplir le formulaire d'édition,
-- cost_per_unit reste la valeur utilisée par tous les calculs.
alter table ingredients add column if not exists purchase_qty numeric(10, 3);
alter table ingredients add column if not exists purchase_unit text;
alter table ingredients add column if not exists purchase_price numeric(10, 2);

-- =====================================================================
-- COMMANDE FOURNISSEURS (espace Direction)
-- Fournisseurs partagés entre les deux restaurants (comme le catalogue
-- d'ingrédients) ; chaque ingrédient peut être rattaché à un seul fournisseur.
-- =====================================================================

create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
alter table suppliers enable row level security;
create policy "suppliers_select" on suppliers for select to authenticated using (true);
create policy "suppliers_write" on suppliers for insert to authenticated with check (is_manager());
create policy "suppliers_update" on suppliers for update to authenticated using (is_manager()) with check (is_manager());
create policy "suppliers_delete" on suppliers for delete to authenticated using (is_manager());

alter table ingredients add column if not exists supplier_id uuid references suppliers (id) on delete set null;

-- L'ingrédient générique "Pâte (base commune)" (créé lors de l'import Excel
-- initial, cf. plus haut) a été décomposé en Farine + Farines graines + Eau
-- sur chaque pizza qui l'utilisait — mêmes coûts totaux, juste plus lisible.
-- (Exécuté une fois manuellement, rien à rejouer ici — mentionné pour la trace.)

-- Import des coûts vins + bière Moretti depuis « cout de revient 25.xlsx »
-- (Feuil3) : 14 vins (ingrédient = la bouteille en ml, recette bouteille =
-- 750ml, recette verre = 120ml — volume de service supposé 12cl) + Birra
-- Moretti (coût connu pour 25cl, réutilisé pour la 50cl). Le vin "Monte
-- Pietroso" et les 9 autres bières du menu n'ont pas de coût dans le
-- fichier — à compléter manuellement, comme tous les antipasti/salades/
-- desserts/boissons/cocktails (aucune donnée source disponible pour eux).
-- (Exécuté une fois manuellement, rien à rejouer ici — mentionné pour la trace.)

-- =====================================================================
-- CRÉNEAUX AUTOMATIQUES (midi + soir) — ouverts chaque nuit sans action de
-- l'équipe. Les capacités par défaut (dernière valeur utilisée avec le
-- bouton "Générer" de Logistique → Créneaux du jour) sont mémorisées par
-- restaurant, pour que la génération automatique sache quoi utiliser.
-- =====================================================================

alter table team_config add column if not exists midi_capacity integer not null default 6;
alter table team_config add column if not exists soir_capacity integer not null default 6;

-- Met à jour la remise à zéro nocturne (même nom de job → remplace la
-- précédente définition) pour régénérer, juste après le nettoyage, les
-- créneaux midi (12h-15h) et soir (18h-minuit) de chaque restaurant avec
-- leur capacité par défaut — plus besoin de cliquer "Générer" chaque jour,
-- et les créneaux du soir sont donc déjà ouverts pendant tout le service
-- de midi pour les clients qui réservent à l'avance.
select cron.schedule(
  'casa-di-nathano-daily-reset',
  '0 4 * * *',
  'insert into daily_sales (restaurant_id, date, menu_item_id, qty) select o.restaurant_id, date(o.created_at), item->>''id'', sum(coalesce((item->>''qty'')::int, 1)) from orders o, jsonb_array_elements(o.items) item where date(o.created_at) < current_date and (o.scheduled_for is null or o.scheduled_for < current_date) and o.is_test = false group by o.restaurant_id, date(o.created_at), item->>''id'' on conflict (restaurant_id, date, menu_item_id) do update set qty = daily_sales.qty + excluded.qty;
   delete from ruptures;
   update dessert_stock set qty = 0;
   update team_config set takeaway_order_counter = 0;
   delete from slots;
   delete from orders where date(created_at) < current_date and (scheduled_for is null or scheduled_for < current_date);
   insert into slots (restaurant_id, label, capacity)
     select tc.restaurant_id, to_char(t, ''HH24:MI''), tc.midi_capacity
     from team_config tc, generate_series(timestamp ''2000-01-01 12:00'', timestamp ''2000-01-01 15:00'', interval ''10 minutes'') t
     union all
     select tc.restaurant_id, to_char(t, ''HH24:MI''), tc.soir_capacity
     from team_config tc, generate_series(timestamp ''2000-01-01 18:00'', timestamp ''2000-01-01 23:50'', interval ''10 minutes'') t
     union all
     select tc.restaurant_id, ''24:00'', tc.soir_capacity
     from team_config tc
     on conflict (restaurant_id, label) do update set capacity = excluded.capacity;'
);

-- Produits disponibles uniquement sur place (glaces, Paris Palerme) —
-- masqués de la borne/équipe quand "À emporter" est sélectionné.
alter table menu_items add column if not exists dine_in_only boolean not null default false;
update menu_items set dine_in_only = true
  where id in ('dessert-gelato-dello-chef', 'dessert-glace-1-boule', 'dessert-glace-2-boules', 'dessert-glace-3-boules', 'dessert-paris-palerme');

-- Formules du midi (panuzzo) — 3 sandwichs, catégorie partagée entre les
-- deux restaurants comme le reste du menu.
insert into menu_items (id, name, price, cat, ingredients) values
  ('panuzzo-poisson', 'Panuzzo Poisson', 9.70, 'panuzzo', '["Saumon","Stracciatella","Roquette","Huile citronnée"]'::jsonb),
  ('panuzzo-viande', 'Panuzzo Viande', 9.70, 'panuzzo', '["Mortadelle","Stracciatella","Roquette","Copeaux de parmesan"]'::jsonb),
  ('panuzzo-vegetarien', 'Panuzzo Végétarien', 9.70, 'panuzzo', '["Tomates séchées","Stracciatella","Roquette","Copeaux de parmesan","Pickles oignons rouges","Poivrons gouttes"]'::jsonb)
on conflict (id) do nothing;

-- Clarifie deux suppléments ambigus (base de la pizza, pas juste un ajout
-- d'ingrédient) — mis en avant spécifiquement pour la 4 Formaggi côté code.
update menu_items set name = 'Supplément base tomate' where id = 'supplement-supp-tomate';
update menu_items set name = 'Supplément base crème' where id = 'supplement-supp-creme';

-- Activer/désactiver les types de service depuis Logistique — par restaurant.
alter table team_config add column if not exists service_dine_in_enabled boolean not null default true;
alter table team_config add column if not exists service_takeaway_enabled boolean not null default true;
alter table team_config add column if not exists service_reserved_enabled boolean not null default true;

-- Nouvelle catégorie "Café/Thés" (cat = 'cafe' côté lib/menu.js).
insert into menu_items (id, name, price, cat) values
  ('cafe-allonge', 'Café allongé', 2.40, 'cafe'),
  ('cafe-expresso', 'Expresso', 2.40, 'cafe'),
  ('cafe-double-expresso', 'Double expresso', 2.40, 'cafe'),
  ('the', 'Thé', 2.40, 'cafe')
on conflict (id) do nothing;

-- =====================================================================
-- LIEN DE COMMANDE À EMPORTER PAR QR CODE (/commande)
-- =====================================================================

-- Numéro affiché quand le click and collect est suspendu.
alter table restaurants add column if not exists phone text;
update restaurants set phone = '06 33 67 62 13' where id = 'riec';
update restaurants set phone = '06 30 05 93 58' where id = 'quimperle';

-- Bouton d'arrêt d'urgence côté Caisse — par restaurant.
alter table team_config add column if not exists takeaway_link_suspended boolean not null default false;

-- =====================================================================
-- NUMÉRO DE COMMANDE À EMPORTER (1 à 99, boucle, remis à zéro chaque nuit)
-- =====================================================================

alter table team_config add column if not exists takeaway_order_counter integer not null default 0;
alter table orders add column if not exists takeaway_number integer;

-- Incrémentation atomique (évite toute course si deux commandes à emporter
-- arrivent au même moment) — restreinte au restaurant du compte appelant
-- via my_restaurant_id(), jamais un restaurant_id fourni par le client.
create or replace function next_takeaway_number()
returns integer
language sql
security definer
set search_path = public
as $$
  update team_config
  set takeaway_order_counter = (takeaway_order_counter % 99) + 1
  where restaurant_id = my_restaurant_id()
  returning takeaway_order_counter;
$$;

grant execute on function next_takeaway_number() to authenticated;

-- Marqueurs de dismissal propres à chaque écran équipe — n'affectent pas le
-- statut global de la commande (status), juste sa visibilité sur cet écran
-- précis : "delivered" pour retirer une commande prête de l'écran Service
-- une fois apportée à table (indépendamment du paiement, qui peut arriver
-- bien plus tard), "drinks_served" pour la retirer de l'écran Boissons une
-- fois les boissons servies.
alter table orders add column if not exists delivered boolean not null default false;
alter table orders add column if not exists drinks_served boolean not null default false;

-- Cidre, ajouté à la catégorie "Bières" (cat = 'biere').
insert into menu_items (id, name, price, cat) values
  ('cidre', 'Cidre', 5.00, 'biere')
on conflict (id) do nothing;

-- La clé primaire de dessert_stock était `key` seul, alors que restaurant_id
-- a été ajouté après coup sans resserrer la contrainte : deux restaurants
-- utilisant le même nom de dessert (ex: 'pannacotta') partagent en réalité
-- la même ligne et s'écrasent silencieusement l'un l'autre à chaque
-- enregistrement. Bascule vers une clé composite (restaurant_id, key), comme
-- déjà fait pour table_plan/team_config/pizza_stock/test_mode.
alter table dessert_stock drop constraint if exists dessert_stock_pkey;
alter table dessert_stock add primary key (restaurant_id, key);

-- Complète les lignes manquantes : chaque dessert déjà suivi (par n'importe
-- quel restaurant) doit exister pour tous les restaurants, à 0 par défaut —
-- sans quoi un restaurant qui n'a jamais encore rempli une case n'aurait
-- simplement aucune ligne pour ce dessert. N'écrase aucune valeur existante.
insert into dessert_stock (restaurant_id, key, qty)
  select r.id, k.key, 0
  from restaurants r
  cross join (select distinct key from dessert_stock) k
on conflict (restaurant_id, key) do nothing;

-- Panna Cotta et Tiramisu sont préparés dans des contenants différents (donc
-- en quantités différentes) selon "sur place" ou "à emporter" : le stock du
-- jour se comptait jusqu'ici sur une seule case en pratique réservée au
-- format à emporter. Ajoute les 3 cases "sur place" manquantes (une par
-- restaurant) ; le Paris Palerme reste une case unique, déjà réservé au sur
-- place puisqu'il n'est jamais proposé à emporter (dine_in_only).
insert into dessert_stock (restaurant_id, key, qty)
  select r.id, k, 0
  from restaurants r
  cross join (values ('pannacotta_sur_place'), ('tiramisu_cafe_sur_place'), ('tiramisu_speculoos_sur_place')) as t(k)
on conflict (restaurant_id, key) do nothing;

-- Note libre sur une commande (distincte des notes par article, ex. parfum de
-- glace) — saisie par les serveuses à la prise de commande, sur place comme
-- à emporter, et affichée en évidence sur les écrans équipe.
alter table orders add column if not exists note text;

-- Vrai quand une serveuse a forcé un créneau déjà plein théoriquement (avec
-- l'accord du pizzaiolo, qui sous-estime parfois sa capacité en début de
-- service) — sert uniquement de trace visible côté équipe (badge sur les
-- tickets), n'affecte pas le décompte de capacité en lui-même.
alter table orders add column if not exists slot_forced boolean not null default false;

-- Met à jour la remise à zéro nocturne (même nom de job → remplace la
-- précédente définition) pour repasser chaque jour le stock de pâtons en
-- illimité (total = 0, voir remainingPizzaStock côté lib/business.js) — les
-- pizzaiolos oublient parfois de le remettre à illimité après un service où
-- ils avaient serré la limite, ce qui contraignait le service suivant sans
-- raison.
--
-- MAJ (voir migrations_manual/ruptures_persistantes.sql) : « delete from
-- ruptures; » retiré — une rupture produit/parfum reste jusqu'à réactivation
-- manuelle dans l'onglet Ruptures.
select cron.schedule(
  'casa-di-nathano-daily-reset',
  '0 4 * * *',
  'insert into daily_sales (restaurant_id, date, menu_item_id, qty) select o.restaurant_id, date(o.created_at), item->>''id'', sum(coalesce((item->>''qty'')::int, 1)) from orders o, jsonb_array_elements(o.items) item where date(o.created_at) < current_date and (o.scheduled_for is null or o.scheduled_for < current_date) and o.is_test = false group by o.restaurant_id, date(o.created_at), item->>''id'' on conflict (restaurant_id, date, menu_item_id) do update set qty = daily_sales.qty + excluded.qty;
   update dessert_stock set qty = 0;
   update team_config set takeaway_order_counter = 0;
   update pizza_stock set total = 0;
   delete from slots;
   delete from orders where date(created_at) < current_date and (scheduled_for is null or scheduled_for < current_date);
   insert into slots (restaurant_id, label, capacity)
     select tc.restaurant_id, to_char(t, ''HH24:MI''), tc.midi_capacity
     from team_config tc, generate_series(timestamp ''2000-01-01 12:00'', timestamp ''2000-01-01 15:00'', interval ''10 minutes'') t
     union all
     select tc.restaurant_id, to_char(t, ''HH24:MI''), tc.soir_capacity
     from team_config tc, generate_series(timestamp ''2000-01-01 18:00'', timestamp ''2000-01-01 23:50'', interval ''10 minutes'') t
     union all
     select tc.restaurant_id, ''24:00'', tc.soir_capacity
     from team_config tc
     on conflict (restaurant_id, label) do update set capacity = excluded.capacity;'
);

-- Permet au pizzaiolo de decider si "Sur place" reserve un creneau four (donc
-- decompte la capacite du creneau vise) ou part directement sans creneau,
-- comme "A emporter tout de suite" (voir SlotsAdmin cote equipe). Dans tous
-- les cas, le paton est decompte (remainingPizzaStock compte pizzaCount sur
-- toutes les commandes actives, quel que soit le type de service) -- seul le
-- decompte des creneaux du jour est concerne par ce reglage.
alter table team_config add column if not exists dine_in_counts_toward_slots boolean not null default true;

-- =====================================================================
-- PAIEMENT ANTICIPE (CAISSE) -- decouple le paiement du statut de la
-- commande, qui reste le seul signal utilise partout ailleurs (Four,
-- Finition, Service, Boissons, Dessert/Cafe) pour savoir si une commande est
-- encore active. Avant cette colonne, "Marquer payee" faisait les deux a la
-- fois (paiement + status="servie"), empechant la caissiere d'encaisser une
-- table pendant que sa commande est encore en preparation -- l'encaissement
-- la faisait disparaitre a tort des ecrans equipe.
alter table orders add column if not exists paid boolean not null default false;

-- =====================================================================
-- ANNULATION D'UN PASSAGE A "servie" -- filet de securite pour un clic sur
-- le mauvais bouton (ex. "Payee et servie" au lieu de "Payee, non servie"
-- en Caisse, ou "Payee" en Finition pour l'a emporter pret) : la commande
-- disparait alors a tort de tous les ecrans equipe (Four, Finition,
-- Service...). Comme aucun autre champ (items[].served, oven_done_at,
-- finition_done_at, delivered, apero_status) n'est touche par ce passage a
-- "servie", il suffit de retenir le statut et l'etat paye juste avant pour
-- restaurer la commande exactement a sa position d'origine. Colonnes
-- effacees (remises a null) une fois la restauration effectuee, pour ne
-- jamais permettre de remonter au-dela de la derniere action volontaire.
alter table orders add column if not exists previous_status text;
alter table orders add column if not exists previous_paid boolean;

-- =====================================================================
-- APPROVISIONNEMENT -- Phase 1 (fournisseurs, produits, mouvements de
-- stock). Prefixe appro_ pour ne jamais entrer en collision avec le module
-- de cout de revient existant (suppliers/ingredients/pizza_ingredients,
-- reserve a la Direction) -- deux systemes distincts avec des audiences et
-- des besoins differents, pas une fusion.
--
-- Stock PARTAGE entre Riec et Casa Di Luigi : une seule cuisine, un seul
-- pool de stock physique, une seule commande hebdomadaire pour les deux
-- adresses. Contrairement au reste du schema, ces tables n'ont donc PAS de
-- restaurant_id -- n'importe quel compte authentifie (les deux comptes de
-- service kiosque, et les managers) lit/ecrit le meme jeu de donnees,
-- exactement comme menu_items.

create table if not exists appro_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  contact_name text,
  phone text,
  email text,
  delivery_day text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists appro_products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  unit text not null,
  primary_supplier_id uuid references appro_suppliers (id) on delete set null,
  current_stock numeric not null default 0,
  alert_threshold numeric,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Table centrale -- toute variation de stock passe obligatoirement par une
-- ligne ici, jamais par une mise a jour directe de appro_products.current_stock
-- (voir trigger appro_recalc_stock plus bas). quantity positif = entree,
-- negatif = sortie.
create table if not exists appro_stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references appro_products (id) on delete cascade,
  movement_type text not null check (movement_type in ('achat', 'vente', 'perte', 'correction', 'retour')),
  quantity numeric not null,
  reason text,
  created_by text,
  created_at timestamptz not null default now()
);

alter table appro_suppliers enable row level security;
alter table appro_products enable row level security;
alter table appro_stock_movements enable row level security;

create policy "appro_suppliers_authenticated_all" on appro_suppliers for all to authenticated using (true) with check (true);
create policy "appro_products_authenticated_all" on appro_products for all to authenticated using (true) with check (true);
create policy "appro_stock_movements_authenticated_all" on appro_stock_movements for all to authenticated using (true) with check (true);

alter publication supabase_realtime add table appro_suppliers;
alter publication supabase_realtime add table appro_products;
alter publication supabase_realtime add table appro_stock_movements;

-- Recalcule current_stock comme la somme de tous les mouvements du produit
-- a chaque insert/update/delete -- jamais de mise a jour directe, pour
-- rester coherent meme avec Riec et Quimperle qui saisissent une reception
-- au meme moment sur des appareils differents.
create or replace function appro_recalc_stock()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  update appro_products
  set current_stock = (select coalesce(sum(quantity), 0) from appro_stock_movements where product_id = coalesce(new.product_id, old.product_id))
  where id = coalesce(new.product_id, old.product_id);
  return null;
end;
$$;

create trigger appro_stock_movements_recalc
after insert or update or delete on appro_stock_movements
for each row execute function appro_recalc_stock();

insert into appro_suppliers (name) values
  ('France Boissons'), ('Grain du Ponant'), ('Danioli'), ('Sysco'),
  ('Arno and Co'), ('Ferme des Mille Loches'), ('Carniato'),
  ('Episaveurs'), ('Terreazur')
on conflict (name) do nothing;

-- =====================================================================
-- APPROVISIONNEMENT -- donnees complementaires : fournisseur emballages
-- + premiers produits identifies, chacun relie a son fournisseur
-- principal existant. appro_products n'a pas de contrainte unique sur le
-- nom (des variantes similaires restent possibles via l'ecran), d'ou le
-- garde "where not exists" plutot qu'un on conflict.

insert into appro_suppliers (name)
values ('Armor Emballages')
on conflict (name) do nothing;

insert into appro_products (name, unit, primary_supplier_id)
select v.name, v.unit, s.id
from (
  values
    ('Eau de source en bouteille 1,5L Cristaline', 'palette', 'Episaveurs'),
    ('Sel de mer fin en sachet 1kg La Tablée', 'colis', 'Episaveurs'),
    ('Regal''ad fruits en sachet 150g Krema', 'colis', 'Episaveurs'),
    ('Sac de conservation gaufré sous vide 30x40 Publiembal', 'paquet', 'Episaveurs'),
    ('Brisure de spéculoos en sachet 1,1kg Biscuiterie Brichard', 'sachet', 'Episaveurs'),
    ('Sauce pimentée en dose 4ml Gyma', 'colis', 'Episaveurs'),
    ('Miel de fleur gastronomie en squeeze 740g Lune de Miel', 'colis', 'Episaveurs'),
    ('Salade jeunes pousses roquette sauvage barquette 250g', 'barquette', 'Terreazur'),
    ('Champignon de Paris brun calibre moyen 3kg', 'colis', 'Terreazur'),
    ('Poitrine fumée', 'kg', 'Arno and Co'),
    ('Bœuf haché', 'kg', 'Arno and Co'),
    ('Courge potimarron', 'kg', 'Ferme des Mille Loches')
) as v(name, unit, supplier_name)
join appro_suppliers s on s.name = v.supplier_name
where not exists (
  select 1 from appro_products p where p.name = v.name
);

-- Les 114 produits restants du catalogue (Grain du Ponant, Sysco,
-- Danioli, Armor Emballages, France Boissons) sont seedes via
-- scripts/seed-appro-catalog.mjs -- pas de bloc SQL ici, la source est
-- deja idempotente (dedup par nom+fournisseur, ignore les noms existants).

-- =====================================================================
-- APPROVISIONNEMENT -- Phase 3 (recettes et decrementation automatique
-- du stock via les ventes).
--
-- appro_recipes : une recette par article vendable du menu (menu_items,
-- id text -- voir menu_items plus haut). Contrairement a pizza_ingredients
-- (module cout de revient, Direction), ce n'est pas une ligne libre par
-- ingredient directement liee au menu_item -- on passe par une recette
-- explicite (avec ses propres notes) pour rester coherent avec le
-- vocabulaire du cahier des charges et permettre une recette "vide"
-- (aucun ingredient) distincte de "pas encore renseignee".
create table if not exists appro_recipes (
  id uuid primary key default gen_random_uuid(),
  menu_item_id text not null
    references menu_items (id)
    on delete cascade,
  notes text,
  created_at timestamptz not null default now(),
  unique (menu_item_id)
);

create table if not exists appro_recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null
    references appro_recipes (id)
    on delete cascade,
  product_id uuid not null
    references appro_products (id)
    on delete restrict,
  quantity_per_unit numeric not null,
  unit text not null,
  unique (recipe_id, product_id)
);

alter table appro_recipes
  enable row level security;
alter table appro_recipe_ingredients
  enable row level security;

create policy "appro_recipes_authenticated_all"
  on appro_recipes
  for all
  to authenticated
  using (true)
  with check (true);

create policy "appro_recipe_ingredients_authenticated_all"
  on appro_recipe_ingredients
  for all
  to authenticated
  using (true)
  with check (true);

alter publication supabase_realtime
  add table appro_recipes;
alter publication supabase_realtime
  add table appro_recipe_ingredients;

-- Tracabilite : quel mouvement de stock vient de quelle commande (utile
-- pour deboguer/auditer une decrementation automatique).
alter table appro_stock_movements
  add column if not exists order_id uuid
    references orders (id)
    on delete set null;

-- Garde-fou anti double-decompte : une commande ne decremente le stock
-- qu'une seule fois dans sa vie, la premiere fois qu'elle passe a
-- "servie" (voir markOrderServed cote appli). Le bouton "Restaurer"
-- (filet de securite ajoute precedemment) ne remet JAMAIS cette colonne
-- a null -- corriger une erreur de clic sur le statut/paiement ne doit
-- pas laisser croire que la nourriture n'a pas ete reellement consommee.
alter table orders
  add column if not exists stock_decremented_at timestamptz;

-- Produit mis en avant sur l'ecran client (badge « Best-seller » sur la carte,
-- kiosque + click & collect). Pilote depuis l'admin Menu ; sans effet ailleurs.
alter table menu_items
  add column if not exists featured boolean not null default false;

-- =====================================================================
-- Engagement client sur les commandes en ligne (click & collect) — anti
-- no-show, SANS compte client. Une ligne order_commitments par commande
-- passee depuis /commande : telephone brut (aucun rapprochement avec un
-- profil), acceptation CGV horodatee, COPIE INTEGRALE du texte CGV affiche
-- au moment de l'acceptation (pas une simple reference de version), et IP
-- capturee cote serveur par la Route Handler /api/commande.
-- =====================================================================
create table if not exists order_commitments (
  id uuid primary key default gen_random_uuid(),
  -- ON DELETE SET NULL (pas cascade) : la preuve de commande doit survivre
  -- à la purge quotidienne de `orders` (cron casa-di-nathano-daily-reset).
  -- Voir migrations_manual/order_commitments_retention.sql.
  order_id uuid
    references orders (id) on delete set null,
  restaurant_id text references restaurants (id),
  customer_phone text not null,
  -- Nom donné par le client (orders.name est purgé chaque nuit, pas ce champ).
  -- Voir migrations_manual/order_commitments_customer_name.sql.
  customer_name text,
  commitment_accepted boolean not null default false,
  commitment_accepted_at timestamptz,
  cgv_text_snapshot text not null,
  cgv_version text,
  ip_address text,
  user_agent text,
  order_status text not null default 'pending',
  created_at timestamptz not null default now()
);

alter table order_commitments add column if not exists customer_name text;

alter table order_commitments
  drop constraint if exists order_commitments_status_chk;
alter table order_commitments
  add constraint order_commitments_status_chk
  check (order_status in
    ('pending', 'picked_up', 'no_show', 'cancelled'));

create index if not exists order_commitments_order_id_idx
  on order_commitments (order_id);
create index if not exists order_commitments_phone_idx
  on order_commitments (customer_phone);

alter table order_commitments enable row level security;

drop policy if exists "order_commitments_select"
  on order_commitments;
drop policy if exists "order_commitments_write"
  on order_commitments;

create policy "order_commitments_select"
  on order_commitments
  for select to authenticated
  using (
    restaurant_id = my_restaurant_id() or is_manager()
  );

create policy "order_commitments_write"
  on order_commitments
  for all to authenticated
  using (restaurant_id = my_restaurant_id())
  with check (restaurant_id = my_restaurant_id());

-- Insertion ATOMIQUE commande + engagement pour le click & collect.
-- security invoker : tourne avec les droits de l'appelant (comme
-- insertOrder cote client aujourd'hui), donc la RLS et
-- my_restaurant_id() s'appliquent normalement. next_takeaway_number()
-- reste security definer et keye sur auth.uid(). L'IP arrive de la
-- Route Handler serveur (jamais du client SQL).
drop function if exists create_takeaway_order(
  jsonb, text, text, jsonb, integer, numeric,
  text, text, text, text
);
drop function if exists create_takeaway_order(
  jsonb, text, text, jsonb, integer, numeric,
  text, text, text, text, text
);

create or replace function create_takeaway_order(
  p_items jsonb,
  p_service_type text,
  p_name text,
  p_slot_allocations jsonb,
  p_pizza_count integer,
  p_total numeric,
  p_customer_phone text,
  p_cgv_text_snapshot text,
  p_cgv_version text,
  p_ip_address text,
  p_user_agent text default null
)
returns table (order_id uuid, takeaway_number integer)
language plpgsql
security invoker
set search_path = public
as $func$
declare
  v_rid text := my_restaurant_id();
  v_num integer := next_takeaway_number();
  v_order_id uuid;
begin
  insert into orders (
    restaurant_id,
    items,
    service_type,
    name,
    slot_allocations,
    pizza_count,
    total,
    status,
    takeaway_number
  )
  values (
    v_rid,
    p_items,
    p_service_type,
    p_name,
    coalesce(p_slot_allocations, '[]'::jsonb),
    coalesce(p_pizza_count, 0),
    coalesce(p_total, 0),
    'attente',
    v_num
  )
  returning id into v_order_id;

  insert into order_commitments (
    order_id,
    restaurant_id,
    customer_phone,
    customer_name,
    commitment_accepted,
    commitment_accepted_at,
    cgv_text_snapshot,
    cgv_version,
    ip_address,
    user_agent,
    order_status
  )
  values (
    v_order_id,
    v_rid,
    p_customer_phone,
    case when nullif(trim(p_name), '') is null or trim(p_name) = 'Commande en ligne' then null else left(trim(p_name), 120) end,
    true,
    now(),
    p_cgv_text_snapshot,
    p_cgv_version,
    p_ip_address,
    p_user_agent,
    'pending'
  );

  -- Fidelite : credite les points sur le numero deja collecte pour
  -- l'engagement client. award_loyalty_points est security definer (donc
  -- insensible a la RLS de cette fonction security invoker) et normalise
  -- lui-meme le telephone. JAMAIS bloquant : une erreur cote fidelite ne
  -- doit pas faire echouer la commande.
  begin
    perform award_loyalty_points(p_customer_phone, coalesce(p_total, 0), v_order_id, 'click_and_collect', v_rid);
  exception when others then
    null;
  end;

  order_id := v_order_id;
  takeaway_number := v_num;
  return next;
end;
$func$;

grant execute on function create_takeaway_order(
  jsonb, text, text, jsonb, integer, numeric,
  text, text, text, text, text
) to authenticated;

-- =====================================================================
-- FIDÉLITÉ CASA — remplace Zerosix. Système maison intégré à l'app.
--
-- Base clients PARTAGÉE entre les deux restaurants (une seule enseigne côté
-- client, un seul solde de points, un seul programme) : comme menu_items /
-- ingredients / appro_*, ces tables n'ont PAS de restaurant_id. La provenance
-- d'un gain est tracée par loyalty_movements.source (click_and_collect / caisse).
--
-- Règles métier (cahier des charges, définitives) :
--   - 1 point = 1 € dépensé, arrondi à l'euro inférieur (floor), sans expiration.
--   - 150 points => bon de 5 €, PUIS le solde repart avec le surplus
--     (145 + 10 => 1 bon + solde 5). Un gros gain déclenche plusieurs bons
--     d'un coup (solde 50 + 400 => 3 bons + solde 0). Voir loyalty_reward_palier_150.
--   - Anniversaire => bon de 5 € automatique, indépendant du solde.
--   - Bons valides 21 jours puis statut 'expire' (jamais supprimés).
--     Réactivation manuelle => repasse 'actif' avec expires_at = now() + 21 j.
--   - Identifiant client unique = téléphone normalisé (0XXXXXXXXX), pas d'email.
-- =====================================================================

-- ------------------------------------------------------- loyalty_customers --
create table if not exists loyalty_customers (
  id uuid primary key default gen_random_uuid(),
  phone text not null unique,               -- forme canonique 0XXXXXXXXX
  nom text,
  date_anniversaire date,
  solde_points integer not null default 0,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------- loyalty_movements --
create table if not exists loyalty_movements (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references loyalty_customers (id) on delete cascade,
  type text not null check (type in ('gain', 'depense', 'ajustement')),
  points integer not null,
  order_id uuid references orders (id) on delete set null,
  source text check (source in ('click_and_collect', 'caisse')),
  created_at timestamptz not null default now()
);
create index if not exists loyalty_movements_customer_id_idx
  on loyalty_movements (customer_id);

-- Motif libre, optionnel. Alimenté uniquement par l'ajout de points manuel
-- depuis la fiche client équipe (ex. « oubli fidélité, commande du 3/09 »).
-- award_loyalty_points ne l'écrit jamais : le motif est posé par un second
-- update juste après, sur le mouvement qu'on vient d'insérer.
alter table loyalty_movements add column if not exists note text;

-- -------------------------------------------------------- loyalty_messages --
-- Créée maintenant, alimentée seulement quand les SMS OVH seront branchés.
create table if not exists loyalty_messages (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references loyalty_customers (id) on delete cascade,
  type text not null check (type in ('anniversaire', 'recompense', 'promo', 'bienvenue')),
  contenu text,
  statut text not null default 'en_attente' check (statut in ('envoye', 'echec', 'en_attente')),
  sent_at timestamptz
);

-- ------------------------------------------------------------- promo_codes --
create table if not exists promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  customer_id uuid references loyalty_customers (id) on delete cascade,
  reduction numeric(10, 2) not null,
  reason text not null check (reason in ('palier_150', 'anniversaire', 'manuel')),
  status text not null default 'actif' check (status in ('actif', 'expire', 'utilise')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists promo_codes_customer_id_idx on promo_codes (customer_id);
create index if not exists promo_codes_status_expires_idx on promo_codes (status, expires_at);

-- 'manuel' : bon ajouté à la main depuis la fiche client (geste commercial).
-- Même validité 21 j, même cron d'expiration et même réactivation que les
-- bons automatiques. Migration pour une base déjà créée :
alter table promo_codes drop constraint if exists promo_codes_reason_check;
alter table promo_codes add constraint promo_codes_reason_check
  check (reason in ('palier_150', 'anniversaire', 'manuel'));

-- RLS : accès complet pour tout compte authentifié (les deux comptes de
-- service kiosque + les managers), comme menu_items / appro_*. La logique
-- sensible (attribution, paliers) passe par des fonctions security definer.
alter table loyalty_customers enable row level security;
alter table loyalty_movements enable row level security;
alter table loyalty_messages enable row level security;
alter table promo_codes enable row level security;

drop policy if exists "loyalty_customers_authenticated_all" on loyalty_customers;
drop policy if exists "loyalty_movements_authenticated_all" on loyalty_movements;
drop policy if exists "loyalty_messages_authenticated_all" on loyalty_messages;
drop policy if exists "promo_codes_authenticated_all" on promo_codes;

create policy "loyalty_customers_authenticated_all" on loyalty_customers for all to authenticated using (true) with check (true);
create policy "loyalty_movements_authenticated_all" on loyalty_movements for all to authenticated using (true) with check (true);
create policy "loyalty_messages_authenticated_all" on loyalty_messages for all to authenticated using (true) with check (true);
create policy "promo_codes_authenticated_all" on promo_codes for all to authenticated using (true) with check (true);

alter publication supabase_realtime add table loyalty_customers;
alter publication supabase_realtime add table loyalty_movements;
alter publication supabase_realtime add table loyalty_messages;
alter publication supabase_realtime add table promo_codes;

-- Dernière activité du client (dernier gain de points). Sert au job de purge
-- des comptes inactifs (voir loyalty-purge-inactifs plus bas). Pour les comptes
-- importés de Zerosix, à réalimenter depuis la colonne « Dernier passage » de
-- l'export via scripts/emit-zerosix-last-activity-sql.mjs.
alter table loyalty_customers
  add column if not exists last_activity_at timestamptz not null default now();

-- ------------------------------------------------- award_loyalty_points() --
-- Point d'entrée unique de l'attribution de points, appelé aussi bien par la
-- caisse (client -> rpc) que par le click & collect (create_takeaway_order).
-- security definer : contourne la RLS et tourne pareil dans les deux chemins.
-- Cherche le client par téléphone normalisé, le crée si besoin, insère un
-- mouvement 'gain' et met à jour le solde. Renvoie le nouveau solde (ou null
-- si le numéro est invalide -- rien n'est écrit dans ce cas).
create or replace function award_loyalty_points(
  p_phone text,
  p_amount numeric,
  p_order_id uuid,
  p_source text
)
returns integer
language plpgsql
security definer
set search_path = public
as $award$
declare
  v_phone text;
  v_customer_id uuid;
  v_points integer;
  v_new_solde integer;
begin
  -- Normalisation défensive : retire séparateurs, ramène +33.../0033... au 0
  -- (métropole) et +590.../+594... au 0 (Guadeloupe / Guyane).
  v_phone := regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g');
  if v_phone like '+33%' then
    v_phone := '0' || substr(v_phone, 4);
  elsif v_phone like '0033%' then
    v_phone := '0' || substr(v_phone, 5);
  elsif v_phone like '+590%' then
    v_phone := '0' || substr(v_phone, 5);
  elsif v_phone like '+594%' then
    v_phone := '0' || substr(v_phone, 5);
  end if;
  if v_phone !~ '^0[1-9][0-9]{8}$' then
    return null;
  end if;

  insert into loyalty_customers (phone)
  values (v_phone)
  on conflict (phone) do nothing;

  select id into v_customer_id from loyalty_customers where phone = v_phone;

  v_points := floor(coalesce(p_amount, 0))::integer;
  if v_points <= 0 then
    -- Passage sans point gagné (montant nul) : compte quand même comme une
    -- activité pour la purge des comptes inactifs.
    update loyalty_customers set last_activity_at = now() where id = v_customer_id
      returning solde_points into v_new_solde;
    return v_new_solde;
  end if;

  -- Le solde est mis à jour AVANT l'insertion du mouvement : le trigger palier
  -- (AFTER INSERT sur loyalty_movements) lit loyalty_customers.solde_points.
  update loyalty_customers
  set solde_points = solde_points + v_points,
      last_activity_at = now()
  where id = v_customer_id;

  insert into loyalty_movements (customer_id, type, points, order_id, source)
  values (v_customer_id, 'gain', v_points, p_order_id, p_source);

  -- Le trigger palier a pu consommer 150 pts par bon débloqué : on renvoie le
  -- solde RÉEL après reset (la caisse et le pass Wallet s'en servent).
  select solde_points into v_new_solde from loyalty_customers where id = v_customer_id;
  return v_new_solde;
end;
$award$;

grant execute on function award_loyalty_points(text, numeric, uuid, text) to authenticated;

-- --------------------------------------------- trigger palier 150 points --
-- Carte consommable : à chaque GAIN, si le solde atteint 150, émet un bon
-- palier_150 (5 €, 21 j) par tranche de 150 PUIS retire 150 pts par bon du
-- solde (le surplus reste). Ex. 145 + 10 => 155 => 1 bon + solde 5 ;
-- 50 + 400 => 450 => 3 bons + solde 0.
-- Ne réagit qu'aux mouvements type='gain' : le mouvement 'depense' inséré
-- ci-dessous re-déclenche le trigger mais sort aussitôt (pas de récursion).
-- Un ajustement négatif ne révoque jamais un bon déjà émis.
create or replace function loyalty_reward_palier_150()
returns trigger
language plpgsql
security definer
set search_path = public
as $palier$
declare
  v_solde integer;
  v_bons integer;
  i integer;
begin
  if new.type <> 'gain' then
    return null;
  end if;

  select solde_points into v_solde from loyalty_customers where id = new.customer_id;
  v_bons := floor(v_solde / 150.0)::integer;
  if v_bons < 1 then
    return null;
  end if;

  for i in 1 .. v_bons loop
    insert into promo_codes (code, customer_id, reduction, reason, status, expires_at)
    values (
      'CASA-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
      new.customer_id,
      5.00,
      'palier_150',
      'actif',
      now() + interval '21 days'
    );
  end loop;

  -- Consomme les points : le solde repart avec le surplus.
  update loyalty_customers
  set solde_points = solde_points - v_bons * 150
  where id = new.customer_id;

  -- created_at = clock_timestamp() (et non now(), figé sur la transaction) pour
  -- que ce mouvement se classe APRÈS le 'gain' qui l'a déclenché dans l'historique.
  insert into loyalty_movements (customer_id, type, points, order_id, source, created_at)
  values (new.customer_id, 'depense', - v_bons * 150, new.order_id, new.source, clock_timestamp());

  return null;
end;
$palier$;

drop trigger if exists loyalty_movements_palier_150 on loyalty_movements;
create trigger loyalty_movements_palier_150
after insert on loyalty_movements
for each row execute function loyalty_reward_palier_150();

-- ------------------------------------------------- jobs quotidiens (cron) --
-- pg_cron pur (pas d'Edge Function) : mêmes conventions que le job
-- 'casa-di-nathano-daily-reset' plus haut. ~05:00 heure du projet.

-- Bons anniversaire : un bon de 5 € (21 j) le jour anniversaire de chaque
-- client. Le NOT EXISTS protège d'un double passage et du cas 29/02.
select cron.schedule(
  'loyalty-anniversaires',
  '0 5 * * *',
  $$
    insert into promo_codes (code, customer_id, reduction, reason, status, expires_at)
    select 'CASA-' || upper(substr(md5(random()::text || lc.id::text), 1, 6)),
           lc.id, 5.00, 'anniversaire', 'actif', now() + interval '21 days'
    from loyalty_customers lc
    where lc.date_anniversaire is not null
      and to_char(lc.date_anniversaire, 'MM-DD') = to_char(current_date, 'MM-DD')
      and not exists (
        select 1 from promo_codes p
        where p.customer_id = lc.id
          and p.reason = 'anniversaire'
          and p.created_at::date = current_date
      );
  $$
);

-- Expiration des bons non utilisés : 'actif' -> 'expire' passé expires_at.
select cron.schedule(
  'loyalty-expire-bons',
  '0 5 * * *',
  $$
    update promo_codes
    set status = 'expire'
    where status = 'actif' and expires_at < now();
  $$
);

-- Purge des comptes fidélité inactifs depuis plus de 18 mois (demande de la
-- direction). Le 1er de chaque mois à 05:30. Suppression définitive : les
-- mouvements, messages et bons du client partent en cascade (FK on delete
-- cascade). Le solde de points restant est perdu, c'est volontaire.
-- `last_activity_at` = dernier gain de points (voir award_loyalty_points), ou
-- pour les comptes Zerosix la date de « Dernier passage » de l'export
-- (backfill via scripts/emit-zerosix-last-activity-sql.mjs).
select cron.schedule(
  'loyalty-purge-inactifs',
  '30 5 1 * *',
  $$
    delete from loyalty_customers
    where last_activity_at < now() - interval '18 months';
  $$
);

-- Pour désactiver : select cron.unschedule('loyalty-purge-inactifs');

-- Purge des preuves de commande (order_commitments : téléphone, IP,
-- user-agent, CGV acceptées) de plus de 24 mois — voir
-- migrations_manual/order_commitments_retention.sql pour le contexte
-- (avant ce fix, elles disparaissaient dès le lendemain avec la commande,
-- via le cascade sur orders).
select cron.schedule(
  'order-commitments-purge',
  '35 5 2 * *',
  $$
    delete from order_commitments
    where created_at < now() - interval '24 months';
  $$
);

-- Pour désactiver : select cron.unschedule('order-commitments-purge');

-- Pour désactiver plus tard :
--   select cron.unschedule('loyalty-anniversaires');
--   select cron.unschedule('loyalty-expire-bons');

-- ----------------------------------------- recherche client (écran Fidélité) --
-- Recherche souple : par nom/prénom (colonne `nom` = "Prénom NOM"),
-- insensible à la casse ET aux accents ("clemence" trouve "Clémence"), ou
-- par fragment de numéro si le terme est surtout numérique (>= 4 chiffres).
-- Passe par une fonction car supabase-js ne peut pas appeler unaccent() dans
-- un .ilike(). Volume faible (~1700 lignes) => pas d'index dédié nécessaire.
create extension if not exists unaccent;

create or replace function search_loyalty_customers(p_term text)
returns setof loyalty_customers
language plpgsql
stable
set search_path = public, extensions
as $search$
declare
  v_term text := trim(coalesce(p_term, ''));
  v_digits text := regexp_replace(coalesce(p_term, ''), '[\s.\-()+]', '', 'g');
begin
  if length(v_term) < 2 then
    return;
  end if;

  if v_digits ~ '^[0-9]{4,}$' then
    return query
      select * from loyalty_customers
      where phone like '%' || v_digits || '%'
      order by nom nulls last
      limit 50;
  else
    return query
      select * from loyalty_customers
      where unaccent(coalesce(nom, '')) ilike '%' || unaccent(v_term) || '%'
      order by nom nulls last
      limit 50;
  end if;
end;
$search$;

grant execute on function search_loyalty_customers(text) to authenticated;

-- --------------------------------------- gabarits de messages fidélité --
-- Textes des SMS fidélité, éditables depuis l'espace Direction (managers).
-- Le contenu est paramétré maintenant ; l'envoi effectif (API OVH) viendra
-- avec la phase G, une fois le nouveau système de caisse en place.
-- Placeholders remplacés à l'envoi : {restaurant} {prenom} {code} {expiration}.
--   bienvenue       : à la création du compte fidélité
--   avis_google     : au 3e passage du client (demande d'avis Google)
--   anniversaire    : le jour de l'anniversaire, avec le bon de 5 €
--   recompense_150  : au franchissement d'un multiple de 150 points, avec le bon
create table if not exists loyalty_message_templates (
  key text primary key,
  label text not null,
  body text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table loyalty_message_templates enable row level security;
drop policy if exists "loyalty_message_templates_select" on loyalty_message_templates;
drop policy if exists "loyalty_message_templates_write" on loyalty_message_templates;
drop policy if exists "loyalty_message_templates_update" on loyalty_message_templates;
drop policy if exists "loyalty_message_templates_delete" on loyalty_message_templates;
create policy "loyalty_message_templates_select" on loyalty_message_templates for select to authenticated using (true);
create policy "loyalty_message_templates_write" on loyalty_message_templates for insert to authenticated with check (is_manager());
create policy "loyalty_message_templates_update" on loyalty_message_templates for update to authenticated using (is_manager()) with check (is_manager());
create policy "loyalty_message_templates_delete" on loyalty_message_templates for delete to authenticated using (is_manager());

do $$
begin
  begin
    execute 'alter publication supabase_realtime add table loyalty_message_templates';
  exception when duplicate_object then null;
  end;
end $$;

insert into loyalty_message_templates (key, label, body) values
  ('bienvenue', 'Message de bienvenue',
   'Bienvenue chez {restaurant} ! Votre carte de fidelite est active : 1 point par euro depense, et un bon de 5 EUR tous les 150 points. A tres vite !'),
  ('avis_google', 'Demande d''avis Google (apres 3 passages)',
   'Merci de votre visite chez {restaurant} ! Si vous avez passe un bon moment, votre avis Google compte beaucoup pour nous : [collez ici votre lien Google]. Merci !'),
  ('anniversaire', 'Message d''anniversaire',
   'Joyeux anniversaire de la part de {restaurant} ! Pour feter ca, un bon de 5 EUR vous attend (code {code}), valable jusqu''au {expiration}. A bientot !'),
  ('recompense_150', 'Bon de 5 EUR - palier 150 points',
   'Bravo {prenom} ! Vous avez atteint 150 points chez {restaurant} : un bon de 5 EUR est a vous (code {code}), valable jusqu''au {expiration}. Merci de votre fidelite !')
on conflict (key) do nothing;

-- =====================================================================
-- SMS FIDÉLITÉ (OVH) -- phase G
-- Chaque insertion pertinente notifie l'Edge Function loyalty-sms via pg_net
-- (même mécanisme que oven-alert-check). La fonction lit le gabarit dans
-- loyalty_message_templates, formate, appelle OVH (ou journalise seulement si
-- LOYALTY_SMS_ENABLED != "true") et écrit une ligne loyalty_messages.
--   promo_code   : bon palier_150 ou anniversaire créé
--   new_customer : nouveau compte fidélité (message de bienvenue)
-- Les bons reason = 'manuel' ne déclenchent RIEN (filtre WHEN ci-dessous).
-- Les 1676 comptes importés de Zerosix sont déjà insérés : le trigger
-- new_customer ne se rejoue pas pour eux.
-- =====================================================================

create extension if not exists pg_net;

-- TG_ARGV[0] = 'promo_code' | 'new_customer'. security definer pour pouvoir
-- appeler net.http_post quel que soit le rôle qui a fait l'insert.
create or replace function loyalty_sms_notify()
returns trigger
language plpgsql
security definer
set search_path = public
as $loyalty_sms$
begin
  perform net.http_post(
    url := 'https://tvuqyrkomuwlapevgekv.functions.supabase.co/loyalty-sms',
    body := jsonb_build_object('event', TG_ARGV[0], 'id', new.id),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  return null;
end;
$loyalty_sms$;

drop trigger if exists loyalty_sms_promo_code on promo_codes;
create trigger loyalty_sms_promo_code
after insert on promo_codes
for each row
when (new.reason in ('palier_150', 'anniversaire'))
execute function loyalty_sms_notify('promo_code');

drop trigger if exists loyalty_sms_new_customer on loyalty_customers;
create trigger loyalty_sms_new_customer
after insert on loyalty_customers
for each row
execute function loyalty_sms_notify('new_customer');

-- Pour couper les SMS sans redéployer : soit passer le secret
-- LOYALTY_SMS_ENABLED sur "false", soit
--   drop trigger loyalty_sms_promo_code on promo_codes;
--   drop trigger loyalty_sms_new_customer on loyalty_customers;

-- =====================================================================
-- GOOGLE WALLET — carte de fidélité dématérialisée (Loyalty pass).
--
-- Additif pur : ne touche NI award_loyalty_points, NI les triggers paliers,
-- NI le calcul du solde. On expose seulement, via des fonctions security
-- definer appelables avec la clé anon (les routes API n'ont pas de session) :
--   - lecture ciblée des infos nécessaires au pass (nom + solde) ;
--   - marquage « pass ajouté » (optimiste au 1er lien généré, le webhook
--     Google confirmera/écrasera plus tard).
-- L'objet Wallet côté Google a un id stable : <issuer>.casa_loyalty_<uuid>.
-- =====================================================================

-- NB : fonctions écrites en une seule ligne (corps en chaîne simple pour les
-- fonctions `language sql`, `$body$` compact pour la plpgsql). C'est la forme
-- exactement appliquée en base ; elle survit à un copier-coller qui écraserait
-- les sauts de ligne dans un bloc `$$ ... $$` multi-ligne.

alter table loyalty_customers add column if not exists wallet_added_at timestamptz;

-- Infos réelles pour construire / signer le pass (route /api/wallet/create-pass).
-- Rien de plus que ce que la fiche client équipe affiche déjà.
create or replace function get_loyalty_wallet_customer(p_id uuid) returns table (nom text, solde_points integer, wallet_added_at timestamptz) language sql security definer set search_path = public as 'select nom, solde_points, wallet_added_at from loyalty_customers where id = p_id';

grant execute on function get_loyalty_wallet_customer(uuid) to anon, authenticated;

-- Résolution téléphone -> (id, solde) pour le hook click & collect, qui ne
-- connaît que le numéro. Normalisation alignée sur award_loyalty_points.
create or replace function resolve_loyalty_wallet_by_phone(p_phone text) returns table (id uuid, solde_points integer) language plpgsql security definer set search_path = public as $body$ declare v_phone text; begin v_phone := regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g'); if v_phone like '+33%' then v_phone := '0' || substr(v_phone, 4); elsif v_phone like '0033%' then v_phone := '0' || substr(v_phone, 5); elsif v_phone like '+590%' then v_phone := '0' || substr(v_phone, 5); elsif v_phone like '+594%' then v_phone := '0' || substr(v_phone, 5); end if; if v_phone !~ '^0[1-9][0-9]{8}$' then return; end if; return query select lc.id, lc.solde_points from loyalty_customers lc where lc.phone = v_phone; end; $body$;

grant execute on function resolve_loyalty_wallet_by_phone(text) to anon, authenticated;

-- Marque le pass comme ajouté. Appelé optimiste par /api/wallet/create-pass
-- dès qu'un saveUrl est généré, puis (plus tard) par le webhook Google.
-- Idempotent : n'écrase pas un horodatage déjà posé.
create or replace function mark_loyalty_wallet_added(p_id uuid) returns void language sql security definer set search_path = public as 'update loyalty_customers set wallet_added_at = now() where id = p_id and wallet_added_at is null';

grant execute on function mark_loyalty_wallet_added(uuid) to anon, authenticated;

-- =====================================================================
-- PAGE CLIENT PUBLIQUE /mon-compte — le client consulte son solde et
-- ajoute sa carte Google Wallet lui-même, sans passer par la pizzeria.
-- Vérification légère (téléphone + nom de famille), pas de vraie auth :
-- l'enjeu est bas (des points de fidélité). Anti-brute-force : rate limit
-- par IP côté base (table loyalty_public_lookups), et réponse identique
-- pour "numéro inconnu" et "nom incorrect" (pas d'oracle d'énumération).
-- =====================================================================

create table if not exists loyalty_public_lookups (id bigint generated always as identity primary key, ip text not null, at timestamptz not null default now());
create index if not exists loyalty_public_lookups_ip_at_idx on loyalty_public_lookups (ip, at desc);
alter table loyalty_public_lookups enable row level security;

-- Résout un client par téléphone + nom de famille pour la page publique.
-- p_nom = nom de famille saisi : match "mot entier" insensible casse/accents
-- dans la colonne nom (souvent "Prénom NOM").
-- Rate limit : seulement si l'appelant est identifiable (p_ip ressemble à une
-- IP). Dans ce cas 20 tentatives / IP / 10 min. Si l'IP n'est pas exploitable
-- ('unknown'), on NE bucketise PAS tous les clients ensemble : garde-fou
-- global très large (200 req 'unknown' / 10 min) uniquement contre un flood.
-- status : 'ok' | 'not_found' | 'rate_limited'. 'not_found' couvre aussi bien
-- "téléphone inconnu" que "nom incorrect" (aucun indice).
create or replace function resolve_loyalty_customer_public(p_phone text, p_nom text, p_ip text) returns table (id uuid, nom text, solde_points integer, status text) language plpgsql security definer set search_path = public, extensions as $body$ declare v_ip text := nullif(btrim(coalesce(p_ip, '')), ''); v_phone text; v_nom text := unaccent(lower(btrim(coalesce(p_nom, '')))); v_known boolean := v_ip is not null and v_ip ~ '^[0-9A-Fa-f:.]{3,45}$'; v_recent integer; begin delete from loyalty_public_lookups where at < now() - interval '1 day'; if v_known then select count(*) into v_recent from loyalty_public_lookups where ip = v_ip and at > now() - interval '10 minutes'; insert into loyalty_public_lookups (ip) values (v_ip); if v_recent >= 20 then return query select null::uuid, null::text, null::integer, 'rate_limited'::text; return; end if; else select count(*) into v_recent from loyalty_public_lookups where ip = 'unknown' and at > now() - interval '10 minutes'; insert into loyalty_public_lookups (ip) values ('unknown'); if v_recent >= 200 then return query select null::uuid, null::text, null::integer, 'rate_limited'::text; return; end if; end if; v_phone := regexp_replace(coalesce(p_phone, ''), '[\s.\-()]', '', 'g'); if v_phone like '+33%' then v_phone := '0' || substr(v_phone, 4); elsif v_phone like '0033%' then v_phone := '0' || substr(v_phone, 5); elsif v_phone like '+590%' then v_phone := '0' || substr(v_phone, 5); elsif v_phone like '+594%' then v_phone := '0' || substr(v_phone, 5); end if; if v_phone !~ '^0[1-9][0-9]{8}$' or length(v_nom) < 2 then return query select null::uuid, null::text, null::integer, 'not_found'::text; return; end if; return query select lc.id, lc.nom, lc.solde_points, 'ok'::text from loyalty_customers lc where lc.phone = v_phone and position(' ' || v_nom || ' ' in ' ' || unaccent(lower(coalesce(lc.nom, ''))) || ' ') > 0 limit 1; if not found then return query select null::uuid, null::text, null::integer, 'not_found'::text; end if; end; $body$;

grant execute on function resolve_loyalty_customer_public(text, text, text) to anon, authenticated;

-- =====================================================================
-- WEBHOOK GOOGLE WALLET (callbacks "save" / "del") — fiabilise
-- wallet_added_at (posé de façon optimiste au clic "Ajouter").
--
-- L'endpoint /api/wallet/callback vérifie la signature ECv2SigningOnly de
-- Google (lib/googleWalletCallback.js) PUIS appelle apply_wallet_callback.
-- La table sert à la déduplication par nonce (Google renvoie le même
-- callback plusieurs fois, best-effort avec retries) + audit léger.
-- RLS activée sans policy : accès uniquement via la fonction security definer.
-- =====================================================================

create table if not exists wallet_callback_events (nonce text primary key, object_id text not null, event_type text not null, received_at timestamptz not null default now());

alter table wallet_callback_events enable row level security;

-- p_object_id : <issuer>.casa_loyalty_<customer_id> (même format que create-pass).
-- Retour : 'applied' | 'duplicate' (nonce déjà vu) | 'unknown_object' (préfixe
-- inattendu / uuid invalide / client introuvable) | 'ignored' (nonce vide ou
-- eventType hors save/del).
create or replace function apply_wallet_callback(p_object_id text, p_event text, p_nonce text) returns text language plpgsql security definer set search_path = public as $body$ declare v_prefix constant text := '3388000000023181954.casa_loyalty_'; v_id_txt text; v_id uuid; v_rows integer; begin if p_nonce is null or btrim(p_nonce) = '' then return 'ignored'; end if; insert into wallet_callback_events (nonce, object_id, event_type) values (p_nonce, coalesce(p_object_id, ''), coalesce(p_event, '')) on conflict (nonce) do nothing; get diagnostics v_rows = row_count; if v_rows = 0 then return 'duplicate'; end if; delete from wallet_callback_events where received_at < now() - interval '30 days'; if p_object_id is null or left(p_object_id, length(v_prefix)) <> v_prefix then return 'unknown_object'; end if; v_id_txt := substr(p_object_id, length(v_prefix) + 1); begin v_id := v_id_txt::uuid; exception when others then return 'unknown_object'; end; if p_event = 'save' then update loyalty_customers set wallet_added_at = now() where id = v_id; elsif p_event = 'del' then update loyalty_customers set wallet_added_at = null where id = v_id; else return 'ignored'; end if; get diagnostics v_rows = row_count; if v_rows = 0 then return 'unknown_object'; end if; return 'applied'; end; $body$;

grant execute on function apply_wallet_callback(text, text, text) to anon, authenticated;

-- =====================================================================
-- COMMANDE À TABLE AUTONOME (« SAT » — Service À Table)
-- Nouveau canal : lien public /sat?table=N que le client scanne à sa
-- table pour commander lui-même, sans remplacer la prise de commande
-- serveuse — les deux alimentent la MÊME commande ouverte par table.
-- Additif pur : rien du pipeline cuisine/service existant n'est modifié.
-- (Repris tel quel dans supabase/migrations_manual/sat.sql.)
-- =====================================================================

-- Registre des tables physiques. Désactivation (active = false) plutôt
-- que suppression dure, pour préserver l'intégrité des commandes qui
-- référencent une table (orders.table_ids).
create table if not exists tables (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  number text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (restaurant_id, number)
);

alter table tables enable row level security;

drop policy if exists "tables_select" on tables;
drop policy if exists "tables_write" on tables;
create policy "tables_select" on tables
  for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "tables_write" on tables
  for all to authenticated
  using (restaurant_id = my_restaurant_id())
  with check (restaurant_id = my_restaurant_id());

alter publication supabase_realtime add table tables;

-- Rattachement structuré à une ou plusieurs tables (tables collées) +
-- libellé texte libre en parallèle (tables non enregistrées, transition).
-- Nullable / défaut vide : commandes existantes valides sans backfill.
alter table orders add column if not exists table_ids text[] not null default '{}';
alter table orders add column if not exists table_label text;

-- Une seule commande sur place ouverte par (jeu de) table(s) : deux /sat
-- concurrents sur la même table (ou /sat T8 + /sat T9 d'une combinaison) ne
-- créent qu'une commande, la 2e insertion échoue (23505) et l'app se rabat
-- sur un ajout. Clé = table_ids complet, trié à l'écriture (app +
-- sat_append_items). Repris dans migrations_manual/orders_one_open_dinein.sql.
create unique index if not exists orders_one_open_dinein_tables
  on orders (restaurant_id, table_ids)
  where service_type = '🍽️ Sur place'
    and status <> 'servie'
    and coalesce(paid, false) = false
    and coalesce(is_test, false) = false
    and coalesce(array_length(table_ids, 1), 0) >= 1;

-- Ajout ATOMIQUE d'articles à une commande sur place déjà ouverte —
-- appelé par la prise de commande serveuse (StaffOrderFlow) ET le lien
-- client /sat. Un seul UPDATE : aucune course si serveuse et client
-- valident au même instant. security invoker : la RLS de orders
-- s'applique, comme create_takeaway_order.
-- p_reopen_kitchen (calculé côté client) : rouvre le circuit cuisine
-- UNIQUEMENT si la commande l'avait déjà dépassé — réplique du garde-fou
-- de EditOrderModal.save(). Les items[].served ne sont jamais touchés :
-- un article déjà en finition ne régresse pas.
-- language sql, corps sans point-virgule interne : le SQL Editor découpe les
-- instructions sur « ; » (un corps multi-lignes plpgsql serait cassé). security
-- invoker par défaut → la RLS de orders s'applique, comme create_takeaway_order.
create or replace function sat_append_items(
  p_order_id uuid,
  p_items jsonb,
  p_added_total numeric,
  p_added_pizza_count integer,
  p_reopen_kitchen boolean,
  p_extra_table_ids text[]
)
returns void
language sql
set search_path = public
as $fn$
  update orders o
  set items = o.items || coalesce(p_items, '[]'::jsonb),
      total = o.total + coalesce(p_added_total, 0),
      pizza_count = o.pizza_count + coalesce(p_added_pizza_count, 0),
      table_ids = (select coalesce(array_agg(distinct e order by e), '{}') from unnest(o.table_ids || coalesce(p_extra_table_ids, '{}'::text[])) as e),
      status = case when coalesce(p_reopen_kitchen, false) and o.status not in ('attente', 'preparation') then 'attente' else o.status end,
      delivered = case when coalesce(p_reopen_kitchen, false) and o.status not in ('attente', 'preparation') then false else o.delivered end,
      apero_status = case when o.apero_status = 'served_by_kitchen' then 'released' else o.apero_status end
  where o.id = p_order_id
$fn$;

grant execute on function sat_append_items(uuid, jsonb, numeric, integer, boolean, text[]) to authenticated;

-- =====================================================================
-- SAT — Phase 7 : reporting de la répartition des sources de commande.
-- Part des lignes/commandes saisies par le client (sat + click_and_collect)
-- vs par la serveuse (source NULL). Additif pur — nouvelle table + nouveau
-- job cron, le job 'casa-di-nathano-daily-reset' n'est pas touché.
-- (Repris dans supabase/migrations_manual/sat_source_stats.sql.)
-- =====================================================================

create table if not exists source_stats_daily (
  restaurant_id text not null references restaurants (id),
  date date not null,
  lines_total integer not null default 0,
  lines_serveuse integer not null default 0,
  lines_sat integer not null default 0,
  lines_click_and_collect integer not null default 0,
  orders_total integer not null default 0,
  orders_with_autonomy integer not null default 0,
  primary key (restaurant_id, date)
);

alter table source_stats_daily enable row level security;
drop policy if exists "source_stats_daily_select" on source_stats_daily;
create policy "source_stats_daily_select" on source_stats_daily
  for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());

alter publication supabase_realtime add table source_stats_daily;

-- Job quotidien à 03:50, AVANT le reset de 04:00. Corps = une seule
-- instruction sans « ; » interne. N'archive que les jours révolus.
select cron.schedule(
  'sat-source-stats-daily',
  '50 3 * * *',
  'insert into source_stats_daily (restaurant_id, date, lines_total, lines_serveuse, lines_sat, lines_click_and_collect, orders_total, orders_with_autonomy)
   select o.restaurant_id, greatest(date(o.created_at), o.scheduled_for),
     count(*),
     count(*) filter (where (it ->> ''source'') is null),
     count(*) filter (where it ->> ''source'' = ''sat''),
     count(*) filter (where it ->> ''source'' = ''click_and_collect''),
     count(distinct o.id),
     count(distinct o.id) filter (where exists (select 1 from jsonb_array_elements(o.items) x where (x ->> ''source'') is not null))
   from orders o cross join lateral jsonb_array_elements(o.items) it
   where date(o.created_at) < current_date and (o.scheduled_for is null or o.scheduled_for < current_date) and o.is_test = false
   group by o.restaurant_id, greatest(date(o.created_at), o.scheduled_for)
   on conflict (restaurant_id, date) do update set
     lines_total = excluded.lines_total,
     lines_serveuse = excluded.lines_serveuse,
     lines_sat = excluded.lines_sat,
     lines_click_and_collect = excluded.lines_click_and_collect,
     orders_total = excluded.orders_total,
     orders_with_autonomy = excluded.orders_with_autonomy'
);
-- Pour désactiver : select cron.unschedule('sat-source-stats-daily');

-- =====================================================================
-- SAT — nom d'affichage libre par table. `tables.number` reste le CODE
-- stable du QR (/sat?table=N) ; `tables.label` est le nom affiché partout,
-- modifiable par l'équipe (« T1 », « E3 »…).
-- (Repris dans supabase/migrations_manual/sat_table_label.sql.)
-- =====================================================================
alter table tables add column if not exists label text;
update tables set label = 'Table ' || number where label is null;

-- =====================================================================
-- Ordre d'affichage des catégories de menu — configurable par la Direction,
-- distinct pour la vue CLIENT (borne, /commande, /sat) et la vue ÉQUIPE
-- (prise de commande). Catalogue partagé (pas de restaurant_id), lecture
-- ouverte (les bornes en ont besoin), écriture réservée aux managers.
-- (Repris dans supabase/migrations_manual/menu_category_order.sql.)
-- =====================================================================
create table if not exists category_order (
  scope text primary key check (scope in ('client', 'staff')),
  keys jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
alter table category_order enable row level security;
drop policy if exists "category_order_select" on category_order;
drop policy if exists "category_order_write" on category_order;
create policy "category_order_select" on category_order for select to authenticated using (true);
create policy "category_order_write" on category_order for all to authenticated using (is_manager()) with check (is_manager());
alter publication supabase_realtime add table category_order;
insert into category_order (scope, keys) values
  ('client', '["pizza","panuzzo","antipasti","salade","boisson","biere","vin","cocktail","cafe","dessert"]'::jsonb),
  ('staff',  '["pizza","panuzzo","antipasti","salade","boisson","biere","vin","cocktail","cafe","dessert"]'::jsonb)
on conflict (scope) do nothing;

-- =====================================================================
-- SAT — signal « ajout client » sur l'écran Service. Horodaté à chaque
-- ajout/commande fait via /sat ; l'écran Service met la pastille de la
-- table tout devant avec un point rose, effacé au clic sur la pastille.
-- (Repris dans supabase/migrations_manual/sat_addition_flag.sql.)
-- =====================================================================
alter table orders add column if not exists sat_addition_at timestamptz;

-- =====================================================================
-- Menu — drapeaux de disponibilité par produit (admin Menu, Direction).
-- takeaway_only : visible uniquement en "à emporter" (miroir dine_in_only).
-- staff_only    : visible uniquement dans les flux équipe (jamais côté
--                 client : borne, /commande, /sat).
-- (Repris dans supabase/migrations_manual/menu_item_availability_flags.sql.)
-- =====================================================================
alter table menu_items add column if not exists takeaway_only boolean not null default false;
alter table menu_items add column if not exists staff_only boolean not null default false;

-- =====================================================================
-- Menu — restriction à un service (admin Menu, Direction). "midi" | "soir"
-- | null (tous les services). Masqué partout où l'on commande tant que ce
-- groupe de service n'est pas ouvert d'après les services de réservation
-- résolus du jour (lib/reservation/services.js activeServiceGroups),
-- coupure identique à la formule du midi (PANUZZO_CUTOFF_HOUR).
-- (Repris dans supabase/migrations_manual/menu_item_service_restriction.sql.)
-- =====================================================================
alter table menu_items add column if not exists service_restriction text;

-- =====================================================================
-- Parfums des glaces / sirops — éditables depuis l'admin Menu (Direction),
-- au lieu des listes codées en dur dans lib/menu.js (conservées comme repli).
-- Catalogue partagé, lecture ouverte, écriture managers.
-- (Repris dans supabase/migrations_manual/menu_flavors.sql.)
-- =====================================================================
create table if not exists menu_flavors (
  id uuid primary key default gen_random_uuid(),
  grp text not null check (grp in ('glace', 'sirop')),
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (grp, name)
);
alter table menu_flavors enable row level security;
drop policy if exists "menu_flavors_select" on menu_flavors;
drop policy if exists "menu_flavors_write" on menu_flavors;
create policy "menu_flavors_select" on menu_flavors for select to authenticated using (true);
create policy "menu_flavors_write" on menu_flavors for all to authenticated using (is_manager()) with check (is_manager());
alter publication supabase_realtime add table menu_flavors;
insert into menu_flavors (grp, name, sort_order) values
  ('glace', 'Vanille', 0), ('glace', 'Fior di latte', 1), ('glace', 'Chocolat', 2),
  ('glace', 'Stracciatella', 3), ('glace', 'Cerise amarena', 4), ('glace', 'Citron', 5),
  ('glace', 'Noisette', 6), ('glace', 'Pistache', 7), ('glace', 'Fraise', 8),
  ('sirop', 'Fraise', 0), ('sirop', 'Framboise', 1), ('sirop', 'Pêche', 2), ('sirop', 'Menthe', 3),
  ('sirop', 'Grenadine', 4), ('sirop', 'Vanille', 5), ('sirop', 'Citron', 6), ('sirop', 'Mojito', 7),
  ('sirop', 'Litchi', 8), ('sirop', 'Yuzu', 9), ('sirop', 'Caramel', 10),
  ('sirop', 'Fruit de la passion', 11), ('sirop', 'Basilic', 12), ('sirop', 'Orgeat', 13)
on conflict (grp, name) do nothing;

-- =====================================================================
-- Sous-catégories de produits (« options ») — généralise menu_flavors :
-- n'importe quel produit peut porter une ou plusieurs sous-catégories
-- (parfums, cuisson, taille…), chacune avec sa liste d'options, son nombre
-- de choix et son caractère obligatoire (portés par le rattachement, pour
-- qu'un même groupe puisse être partagé entre produits). Catalogue partagé,
-- lecture ouverte, écriture managers.
-- (Repris dans supabase/migrations_manual/menu_item_options.sql — qui reprend
-- les données de menu_flavors puis supprime cette table.)
-- =====================================================================
create table if not exists menu_option_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists menu_options (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references menu_option_groups (id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (group_id, name)
);
create table if not exists menu_item_option_groups (
  id uuid primary key default gen_random_uuid(),
  menu_item_id text not null references menu_items (id) on delete cascade,
  group_id uuid not null references menu_option_groups (id) on delete cascade,
  choices integer not null default 1,
  required boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (menu_item_id, group_id)
);
alter table menu_option_groups enable row level security;
alter table menu_options enable row level security;
alter table menu_item_option_groups enable row level security;
drop policy if exists "menu_option_groups_select" on menu_option_groups;
drop policy if exists "menu_option_groups_write" on menu_option_groups;
create policy "menu_option_groups_select" on menu_option_groups for select to authenticated using (true);
create policy "menu_option_groups_write" on menu_option_groups for all to authenticated using (is_manager()) with check (is_manager());
drop policy if exists "menu_options_select" on menu_options;
drop policy if exists "menu_options_write" on menu_options;
create policy "menu_options_select" on menu_options for select to authenticated using (true);
create policy "menu_options_write" on menu_options for all to authenticated using (is_manager()) with check (is_manager());
drop policy if exists "menu_item_option_groups_select" on menu_item_option_groups;
drop policy if exists "menu_item_option_groups_write" on menu_item_option_groups;
create policy "menu_item_option_groups_select" on menu_item_option_groups for select to authenticated using (true);
create policy "menu_item_option_groups_write" on menu_item_option_groups for all to authenticated using (is_manager()) with check (is_manager());
alter publication supabase_realtime add table menu_option_groups;
alter publication supabase_realtime add table menu_options;
alter publication supabase_realtime add table menu_item_option_groups;

insert into menu_option_groups (id, name, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'Parfum glace', 0),
  ('22222222-2222-2222-2222-222222222222', 'Parfum sirop', 1)
on conflict (id) do nothing;
insert into menu_options (group_id, name, sort_order)
  select '11111111-1111-1111-1111-111111111111', name, sort_order from menu_flavors where grp = 'glace'
on conflict (group_id, name) do nothing;
insert into menu_options (group_id, name, sort_order)
  select '22222222-2222-2222-2222-222222222222', name, sort_order from menu_flavors where grp = 'sirop'
on conflict (group_id, name) do nothing;
insert into menu_item_option_groups (menu_item_id, group_id, choices, required, sort_order)
  select id, '11111111-1111-1111-1111-111111111111', 1, true, 0 from menu_items where name = 'Glace 1 boule'
on conflict (menu_item_id, group_id) do nothing;
insert into menu_item_option_groups (menu_item_id, group_id, choices, required, sort_order)
  select id, '11111111-1111-1111-1111-111111111111', 2, true, 0 from menu_items where name = 'Glace 2 boules'
on conflict (menu_item_id, group_id) do nothing;
insert into menu_item_option_groups (menu_item_id, group_id, choices, required, sort_order)
  select id, '11111111-1111-1111-1111-111111111111', 3, true, 0 from menu_items where name = 'Glace 3 boules'
on conflict (menu_item_id, group_id) do nothing;
insert into menu_item_option_groups (menu_item_id, group_id, choices, required, sort_order)
  select id, '22222222-2222-2222-2222-222222222222', 1, true, 0 from menu_items where name = 'Sirop à l''eau'
on conflict (menu_item_id, group_id) do nothing;
insert into menu_item_option_groups (menu_item_id, group_id, choices, required, sort_order)
  select id, '22222222-2222-2222-2222-222222222222', 1, true, 0 from menu_items where name = 'Diabolo'
on conflict (menu_item_id, group_id) do nothing;
update ruptures set item_id = 'opt:11111111-1111-1111-1111-111111111111:' || substring(item_id from 14) where item_id like 'flavor:glace:%';
update ruptures set item_id = 'opt:22222222-2222-2222-2222-222222222222:' || substring(item_id from 14) where item_id like 'flavor:sirop:%';
drop table if exists menu_flavors;


-- =====================================================================
-- Module « Tables / Réservation » — Phase 1 : schéma
-- (Repris dans supabase/migrations_manual/reservations.sql.)
-- Moteur de réservation + optimisation de salle. Base unique partagée par
-- les 3 déploiements : cloisonnement par restaurant_id text + RLS. La table
-- `tables` (SAT) est étendue, pas dupliquée.
-- =====================================================================
-- T (table 70x70) / D (porte) / W (zone travail-attente). Une table 70x70
-- 1 case = 1 table (cell_size_cm = 70). Une case peut être coupée en 2
-- demi-cases (35 cm) — objet {s,a,b}. Plusieurs plans nommés par resto.
create table if not exists room_layouts (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), name text not null default 'Salle', grid_rows int not null default 10, grid_cols int not null default 10, cell_size_cm int not null default 70, cells jsonb not null default '[]'::jsonb, updated_at timestamptz not null default now(), unique (restaurant_id, name));
alter table room_layouts alter column cell_size_cm set default 70;
update room_layouts set cell_size_cm = 70 where jsonb_typeof(cells) is null or cells = '[]'::jsonb or (jsonb_typeof(cells) = 'array' and jsonb_array_length(cells) = 0);
-- Zone ouverte / fermée (interrupteur rapide, ex. terrasse fermée s'il pleut).
alter table room_layouts add column if not exists active boolean not null default true;

-- ---- `tables` (SAT) : extension géométrie + capacité + combinaisons ------
-- Colonnes nullables : une table SAT existante n'est pas encore placée.
alter table tables add column if not exists layout_id uuid references room_layouts (id) on delete set null;
alter table tables add column if not exists grid_row int;
alter table tables add column if not exists grid_col int;
alter table tables add column if not exists capacity_base int not null default 2;
alter table tables add column if not exists usually_combined_with uuid[] not null default '{}';
alter table tables add column if not exists combinable_with uuid[] not null default '{}';
alter table tables add column if not exists non_combinable_with uuid[] not null default '{}';

-- Panneau de config table (façon TheFork) : capacités min/préférée/max,
-- visibilité réservation en ligne, blocage, ordre de priorité de remplissage.
alter table tables add column if not exists capacity_min int not null default 1;
alter table tables add column if not exists capacity_preferred int not null default 2;
alter table tables add column if not exists capacity_max int not null default 2;
alter table tables add column if not exists bookable_online boolean not null default true;
alter table tables add column if not exists blocked boolean not null default false;
alter table tables add column if not exists priority_order int;
update tables set capacity_preferred = greatest(1, coalesce(capacity_base, 2)), capacity_max = greatest(1, coalesce(capacity_base, 2)) where capacity_base is not null;

-- ---- Combinaisons de tables valides (précalculées ou à la volée) ---------
create table if not exists table_combinations (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), table_ids uuid[] not null, capacity int not null, is_usual boolean not null default true, penalty_score int not null default 0, created_at timestamptz not null default now());

-- ---- Réservations -------------------------------------------------------
create table if not exists reservations (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), customer_name text, customer_phone text, party_size int not null, requested_at timestamptz not null, estimated_duration_minutes int not null default 90, status text not null default 'confirmed' check (status in ('confirmed', 'seated', 'completed', 'cancelled', 'no_show')), arrived_at timestamptz, departed_at timestamptz, note text, source text not null default 'client', created_at timestamptz not null default now());
-- Zone (plan de salle) souhaitée par le client sur /reserver quand il y a
-- plusieurs room_layouts. null = pas de préférence.
alter table reservations add column if not exists preferred_layout_id uuid references room_layouts (id) on delete set null;
-- Lien commande sur place -> réservation honorée (marque l'arrivée, la fin,
-- pré-remplit la fidélité en caisse). Placé après la DDL de reservations.
alter table orders add column if not exists reservation_id uuid references reservations (id) on delete set null;

-- ---- Affectation table(s) <-> réservation -------------------------------
-- restaurant_id dénormalisé pour aligner la RLS sur le reste du schéma.
create table if not exists reservation_table_assignments (reservation_id uuid not null references reservations (id) on delete cascade, table_id uuid not null references tables (id) on delete cascade, restaurant_id text not null references restaurants (id), assigned_manually boolean not null default false, primary key (reservation_id, table_id));

-- ---- Contraintes de circulation (connectivité + largeur) --------------
-- endpoint_a / endpoint_b = jsonb {row, col} sur la grille du layout.
create table if not exists circulation_constraints (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), layout_id uuid references room_layouts (id) on delete cascade, name text not null, endpoint_a jsonb not null, endpoint_b jsonb not null, min_width_cells int not null default 2, priority text not null default 'obligatoire' check (priority in ('obligatoire', 'fortement_recommande', 'preferable')), created_at timestamptz not null default now());

-- ---- Services par défaut (1er, 2e, 3e...) -----------------------------
create table if not exists service_templates (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), service_number int not null, label text, default_start_time time not null, default_end_time time not null, max_covers int, active_by_default boolean not null default true, unique (restaurant_id, service_number));
-- Activation par jour de semaine (0 = dimanche … 6 = samedi). Remplace la lecture
-- de active_by_default (conservée comme repli). {} = jamais actif par défaut.
alter table service_templates add column if not exists active_weekdays int[] not null default '{0,1,2,3,4,5,6}';
update service_templates set active_weekdays = array[]::int[] where active_by_default = false and active_weekdays = '{0,1,2,3,4,5,6}';
-- Couverts max par zone (= par room_layouts) : { "<layout_id>": 40, ... }.
-- {} = pas de découpage → repli sur max_covers. max_covers = somme (côté app).
alter table service_templates add column if not exists max_covers_by_layout jsonb not null default '{}'::jsonb;

-- ---- Ajustements ponctuels par date (dont services auto-générés) ------
create table if not exists service_overrides (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), date date not null, service_number int not null, start_time time not null, end_time time not null, max_covers int, is_active boolean not null default true, auto_generated boolean not null default false, unique (restaurant_id, date, service_number));
alter table service_overrides add column if not exists max_covers_by_layout jsonb not null default '{}'::jsonb;

-- ---- Planning annuel des fermetures / ouvertures exceptionnelles ------
-- Plage [date_start, date_end] inclusive. service_number NULL = toute la
-- pizzeria. mode 'off' = ferme, 'on' = ré-ouverture exceptionnelle.
-- Priorité : service_overrides (date exacte) > exception la plus étroite
--            (service précis > global, off > on) > jour de semaine du template.
create table if not exists service_exceptions (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), date_start date not null, date_end date not null, service_number int, mode text not null default 'off' check (mode in ('on', 'off')), label text, created_at timestamptz not null default now(), check (date_end >= date_start));

-- ---- Réglages réservation par restaurant -----------------------------
create table if not exists reservation_settings (restaurant_id text primary key references restaurants (id), earliest_service_time time not null default '12:00', latest_service_time time not null default '22:30', safety_margin_minutes int not null default 15, slot_granularity_minutes int not null default 15, booking_lead_minutes int not null default 30, online_booking_enabled boolean not null default false);
alter table reservation_settings add column if not exists booking_lead_minutes int not null default 30;
alter table reservation_settings alter column earliest_service_time set default '12:00';

-- ---- RLS -------------------------------------------------------------
alter table room_layouts enable row level security;
alter table table_combinations enable row level security;
alter table reservations enable row level security;
alter table reservation_table_assignments enable row level security;
alter table circulation_constraints enable row level security;
alter table service_templates enable row level security;
alter table service_overrides enable row level security;
alter table service_exceptions enable row level security;
alter table reservation_settings enable row level security;

drop policy if exists "room_layouts_select" on room_layouts;
drop policy if exists "room_layouts_write" on room_layouts;
create policy "room_layouts_select" on room_layouts for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "room_layouts_write" on room_layouts for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "table_combinations_select" on table_combinations;
drop policy if exists "table_combinations_write" on table_combinations;
create policy "table_combinations_select" on table_combinations for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "table_combinations_write" on table_combinations for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "reservations_select" on reservations;
drop policy if exists "reservations_write" on reservations;
create policy "reservations_select" on reservations for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "reservations_write" on reservations for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "reservation_table_assignments_select" on reservation_table_assignments;
drop policy if exists "reservation_table_assignments_write" on reservation_table_assignments;
create policy "reservation_table_assignments_select" on reservation_table_assignments for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "reservation_table_assignments_write" on reservation_table_assignments for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "circulation_constraints_select" on circulation_constraints;
drop policy if exists "circulation_constraints_write" on circulation_constraints;
create policy "circulation_constraints_select" on circulation_constraints for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "circulation_constraints_write" on circulation_constraints for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "service_templates_select" on service_templates;
drop policy if exists "service_templates_write" on service_templates;
create policy "service_templates_select" on service_templates for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "service_templates_write" on service_templates for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "service_overrides_select" on service_overrides;
drop policy if exists "service_overrides_write" on service_overrides;
create policy "service_overrides_select" on service_overrides for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "service_overrides_write" on service_overrides for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "service_exceptions_select" on service_exceptions;
drop policy if exists "service_exceptions_write" on service_exceptions;
create policy "service_exceptions_select" on service_exceptions for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "service_exceptions_write" on service_exceptions for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

drop policy if exists "reservation_settings_select" on reservation_settings;
drop policy if exists "reservation_settings_write" on reservation_settings;
create policy "reservation_settings_select" on reservation_settings for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "reservation_settings_write" on reservation_settings for all to authenticated using (restaurant_id = my_restaurant_id()) with check (restaurant_id = my_restaurant_id());

-- ---- Realtime ------------------------------------------------------
alter publication supabase_realtime add table room_layouts;
alter publication supabase_realtime add table table_combinations;
alter publication supabase_realtime add table reservations;
alter publication supabase_realtime add table reservation_table_assignments;
alter publication supabase_realtime add table circulation_constraints;
alter publication supabase_realtime add table service_templates;
alter publication supabase_realtime add table service_overrides;
alter publication supabase_realtime add table service_exceptions;

-- ---- Blocage de la réservation en ligne par service/date (voir
-- migrations_manual/online_booking_closures.sql : table, policies, realtime
-- et trigger check_online_booking_open sur reservations source = 'client').
create table if not exists online_booking_closures (id uuid primary key default gen_random_uuid(), restaurant_id text not null references restaurants (id), date date not null, service_number int not null, start_time time not null, end_time time not null, max_covers int check (max_covers >= 0), created_at timestamptz not null default now(), unique (restaurant_id, date, service_number));
alter table online_booking_closures enable row level security;
drop policy if exists "online_booking_closures_select" on online_booking_closures;
drop policy if exists "online_booking_closures_write" on online_booking_closures;
create policy "online_booking_closures_select" on online_booking_closures for select to authenticated using (restaurant_id = my_restaurant_id() or is_manager());
create policy "online_booking_closures_write" on online_booking_closures for all to authenticated using (restaurant_id = my_restaurant_id() or is_manager()) with check (restaurant_id = my_restaurant_id() or is_manager());
alter publication supabase_realtime add table online_booking_closures;
create or replace function check_online_booking_open() returns trigger language plpgsql as $$
declare
  c record;
  booked int;
begin
  if new.source <> 'client' then
    return new;
  end if;
  for c in
    select * from online_booking_closures x
    where x.restaurant_id = new.restaurant_id
      and x.date = (new.requested_at at time zone 'UTC')::date
      and (new.requested_at at time zone 'UTC')::time >= x.start_time
      and (new.requested_at at time zone 'UTC')::time < x.end_time
  loop
    if c.max_covers is null then
      raise exception 'online_booking_closed' using errcode = 'P0001';
    end if;
    select coalesce(sum(r.party_size), 0) into booked
    from reservations r
    where r.restaurant_id = new.restaurant_id
      and r.status not in ('cancelled', 'no_show')
      and (r.requested_at at time zone 'UTC')::date = c.date
      and (r.requested_at at time zone 'UTC')::time >= c.start_time
      and (r.requested_at at time zone 'UTC')::time < c.end_time;
    if booked + new.party_size > c.max_covers then
      raise exception 'online_booking_limit_reached' using errcode = 'P0001';
    end if;
  end loop;
  return new;
end;
$$;
drop trigger if exists reservations_check_online_booking_open on reservations;
create trigger reservations_check_online_booking_open before insert on reservations for each row execute function check_online_booking_open();

-- ---- Amorces ------------------------------------------------------
insert into reservation_settings (restaurant_id) values ('riec'), ('quimperle') on conflict (restaurant_id) do nothing;
insert into room_layouts (restaurant_id, name) values ('riec', 'Salle'), ('quimperle', 'Salle') on conflict (restaurant_id, name) do nothing;

-- ---- Garde-fou capacité créneaux click & collect (voir migrations_manual/
-- slot_capacity_guard.sql pour le contexte complet du bug corrigé) --------
create or replace function check_slot_capacity()
returns trigger
language plpgsql
security definer
set search_path = public
as $func$
declare
  alloc jsonb;
  v_slot_id uuid;
  v_qty integer;
  v_capacity integer;
  v_slot_exists boolean;
  v_other_used integer;
  by_slot jsonb := '{}'::jsonb;
  k text;
begin
  if new.is_test then
    return new;
  end if;
  if new.slot_allocations is null or jsonb_array_length(new.slot_allocations) = 0 then
    return new;
  end if;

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

    select capacity, true into v_capacity, v_slot_exists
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

    if (coalesce(v_other_used, 0) + v_qty) > v_capacity and not coalesce(new.slot_forced, false) then
      raise exception 'Créneau complet (% pizza(s) déjà prévues sur % places) — confirmation de forçage requise.', coalesce(v_other_used, 0), v_capacity;
    end if;
  end loop;

  return new;
end;
$func$;

drop trigger if exists trg_check_slot_capacity on orders;
create trigger trg_check_slot_capacity
  before insert or update of slot_allocations, slot_forced on orders
  for each row
  execute function check_slot_capacity();

-- =====================================================================
-- Historique des modifications de team_config (voir migrations_manual/team_config_audit.sql)
-- =====================================================================

create table if not exists team_config_audit (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default now(),
  restaurant_id text not null,
  changes jsonb not null,
  auth_uid uuid,
  session_id text,
  ip_address text,
  user_agent text
);

create index if not exists team_config_audit_restaurant_changed_at_idx
  on team_config_audit (restaurant_id, changed_at desc);

alter table team_config_audit enable row level security;

-- Lecture : son propre restaurant ou la Direction. Aucune policy d'écriture :
-- seul le trigger (security definer) insère, l'historique n'est pas modifiable.
drop policy if exists "team_config_audit_select" on team_config_audit;
create policy "team_config_audit_select" on team_config_audit
  for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());

create or replace function log_team_config_change()
returns trigger
language plpgsql
security definer set search_path = public
as $fn$
declare
  diff jsonb := '{}'::jsonb;
  k text;
  o jsonb := to_jsonb(old) - 'takeaway_order_counter';
  n jsonb := to_jsonb(new) - 'takeaway_order_counter';
  h jsonb := nullif(current_setting('request.headers', true), '')::jsonb;
  c jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  for k in select jsonb_object_keys(n) loop
    if o -> k is distinct from n -> k then
      diff := diff || jsonb_build_object(k, case when k = 'pin' then jsonb_build_object('old', '***', 'new', '***') else jsonb_build_object('old', o -> k, 'new', n -> k) end);
    end if;
  end loop;
  if diff <> '{}'::jsonb then
    insert into team_config_audit (restaurant_id, changes, auth_uid, session_id, ip_address, user_agent)
    values (new.restaurant_id, diff, auth.uid(), c ->> 'session_id', h ->> 'cf-connecting-ip', h ->> 'user-agent');
  end if;
  return null;
end;
$fn$;

drop trigger if exists team_config_audit_trg on team_config;
create trigger team_config_audit_trg
  after update on team_config
  for each row execute function log_team_config_change();

notify pgrst, 'reload schema';

-- =====================================================================
-- Formules (pizza + dessert + soda, etc.) — voir supabase/migrations_manual/formulas.sql
-- pour le détail des colonnes. Édité depuis Direction → Formules.
-- =====================================================================
create table if not exists formulas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  price numeric(10, 2) not null default 0,
  dine_in boolean not null default true,
  takeaway boolean not null default true,
  restaurant_ids text[] not null default '{}',
  service_slots text[] not null default '{}',
  slots jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

alter table formulas enable row level security;
drop policy if exists "formulas_select" on formulas;
drop policy if exists "formulas_write" on formulas;
create policy "formulas_select" on formulas for select to authenticated using (true);
create policy "formulas_write" on formulas for all to authenticated using (is_manager()) with check (is_manager());

alter publication supabase_realtime add table formulas;

notify pgrst, 'reload schema';

-- =====================================================================
-- Origine de saisie des commandes (bouton « i ») — voir supabase/migrations_manual/orders_entered_by.sql
-- =====================================================================
alter table orders add column if not exists entered_by text;

alter table orders drop constraint if exists orders_entered_by_check;
alter table orders add constraint orders_entered_by_check check (entered_by is null or entered_by in ('team', 'client'));

-- Click & collect / livraison : toute commande qui a un engagement client est une commande client.
create or replace function mark_order_entered_by_client()
returns trigger
language plpgsql
security definer
set search_path = public
as $fn$
begin
  if new.order_id is not null then
    update orders set entered_by = 'client' where id = new.order_id and entered_by is null;
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_mark_order_entered_by_client on order_commitments;
create trigger trg_mark_order_entered_by_client
  after insert on order_commitments
  for each row execute function mark_order_entered_by_client();

-- Rattrapage des commandes click & collect / livraison déjà en base.
update orders set entered_by = 'client'
where entered_by is null
  and id in (select order_id from order_commitments where order_id is not null);


notify pgrst, 'reload schema';
