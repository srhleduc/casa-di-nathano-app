-- =====================================================================
-- LISTE QUIMPERLÉ — liste quotidienne de ce qui manque à Casa Di Luigi
-- (Quimperlé) pour le lendemain ; Riec (où tout est stocké et produit)
-- la prépare ensuite.
--
-- Les ingrédients proposés sont ceux cochés sur chaque plat dans Logistique →
-- Menu (champ `ingredients` de menu_items). Le module « coût de revient »
-- (ingredients / pizza_ingredients) n'est pas utilisé.
--
-- - order_list_lines    : la liste en cours (une ligne par produit demandé,
--                         avec sa quantité). Partagée entre Quimperlé (qui la
--                         remplit) et Riec (qui la lit et coche), donc SANS
--                         restaurant_id : tout compte authentifié lit/écrit,
--                         comme les tables appro_*.
-- - order_list_products : produits fixes qui ne viennent ni du menu ni d'un
--                         ingrédient (ménage : lavettes, serpillères…).
--                         Éditable par la Direction.
-- - order_list_hidden   : produits du catalogue (ingrédients / articles du
--                         menu) que la Direction masque de la liste.
-- - order_list_rayons   : rayon de chaque ingrédient dans la liste (Base,
--                         Viandes, Fromages…). Clé = 'ing:' + nom en minuscules
--                         sans accents. Pas de ligne = « Autres ingrédients ».
--
-- Le catalogue proposé est calculé par l'app à partir du menu : ajouter ou
-- retirer une pizza / un produit met la liste à jour sans rien refaire ici.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- =====================================================================

create table if not exists order_list_lines (
  key text primary key, -- 'ing:<nom>' | 'menu:<id>' | 'prod:<uuid>' | 'manual:<uuid>'
  label text not null,
  category text not null,
  qty integer not null default 1 check (qty > 0),
  done boolean not null default false,
  manual boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists order_list_products (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  category text not null,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists order_list_hidden (
  key text primary key,
  created_at timestamptz not null default now()
);

create table if not exists order_list_rayons (
  key text primary key,
  category text not null,
  created_at timestamptz not null default now()
);

alter table order_list_lines enable row level security;
alter table order_list_products enable row level security;
alter table order_list_hidden enable row level security;
alter table order_list_rayons enable row level security;

drop policy if exists "order_list_lines_all" on order_list_lines;
create policy "order_list_lines_all" on order_list_lines for all to authenticated using (true) with check (true);

-- Produits fixes, masquages et rayons : lecture pour tous, écriture Direction.
drop policy if exists "order_list_products_select" on order_list_products;
drop policy if exists "order_list_products_write" on order_list_products;
create policy "order_list_products_select" on order_list_products for select to authenticated using (true);
create policy "order_list_products_write" on order_list_products for all to authenticated using (is_manager()) with check (is_manager());

drop policy if exists "order_list_hidden_select" on order_list_hidden;
drop policy if exists "order_list_hidden_write" on order_list_hidden;
create policy "order_list_hidden_select" on order_list_hidden for select to authenticated using (true);
create policy "order_list_hidden_write" on order_list_hidden for all to authenticated using (is_manager()) with check (is_manager());

drop policy if exists "order_list_rayons_select" on order_list_rayons;
drop policy if exists "order_list_rayons_write" on order_list_rayons;
create policy "order_list_rayons_select" on order_list_rayons for select to authenticated using (true);
create policy "order_list_rayons_write" on order_list_rayons for all to authenticated using (is_manager()) with check (is_manager());

do $$
begin
  alter publication supabase_realtime add table order_list_lines;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table order_list_products;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table order_list_hidden;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table order_list_rayons;
exception when duplicate_object then null;
end $$;

-- Produits de ménage de départ (modifiables ensuite depuis la liste, côté Direction).
insert into order_list_products (label, category, position)
select v.label, 'Ménage', v.position
from (values
  ('Lavettes', 0),
  ('Produit nettoyant (pschit)', 1),
  ('Serpillères', 2),
  ('Tabliers', 3),
  ('Torchons', 4)
) as v(label, position)
where not exists (select 1 from order_list_products p where p.label = v.label and p.category = 'Ménage');

-- Rayons de départ des ingrédients actuellement au menu (on n'écrase jamais un
-- choix déjà fait). Ajustable ensuite depuis la liste (« Modifier la liste »).
insert into order_list_rayons (key, category) values
  ('ing:tomate', 'Base'),
  ('ing:creme', 'Base'),
  ('ing:creme au citron et thym', 'Base'),
  ('ing:creme de pistache', 'Base'),
  ('ing:pesto', 'Base'),
  ('ing:huile citronnee', 'Huiles'),
  ('ing:huile d''olive a la truffe', 'Huiles'),
  ('ing:huile de basilic', 'Huiles'),
  ('ing:huile de gingembre', 'Huiles'),
  ('ing:huile de romarin', 'Huiles'),
  ('ing:huiles fumee', 'Huiles'),
  ('ing:jambon blanc', 'Viandes'),
  ('ing:jambon blanc a la truffe', 'Viandes'),
  ('ing:jambon de parme', 'Viandes'),
  ('ing:jambon de parme a la truffe', 'Viandes'),
  ('ing:lard fume', 'Viandes'),
  ('ing:merguez', 'Viandes'),
  ('ing:mortadella', 'Viandes'),
  ('ing:mortadelle', 'Viandes'),
  ('ing:nduja', 'Viandes'),
  ('ing:pulled pork vegetarien', 'Viandes'),
  ('ing:saumon', 'Viandes'),
  ('ing:speck', 'Viandes'),
  ('ing:spianata piccante', 'Viandes'),
  ('ing:viande hachee', 'Viandes'),
  ('ing:chevre', 'Fromages'),
  ('ing:copeaux de parmesan', 'Fromages'),
  ('ing:fior di latte', 'Fromages'),
  ('ing:gorgonzola', 'Fromages'),
  ('ing:mont d''or', 'Fromages'),
  ('ing:mozzarella de bufflonne', 'Fromages'),
  ('ing:parmesan', 'Fromages'),
  ('ing:scarmorza fumee', 'Fromages'),
  ('ing:stracciatella', 'Fromages'),
  ('ing:taleggio', 'Fromages'),
  ('ing:ail', 'Légumes & herbes'),
  ('ing:basilic', 'Légumes & herbes'),
  ('ing:betterave chioggia', 'Légumes & herbes'),
  ('ing:champignons', 'Légumes & herbes'),
  ('ing:fleurs alpines', 'Légumes & herbes'),
  ('ing:origan', 'Légumes & herbes'),
  ('ing:pommes de terre', 'Légumes & herbes'),
  ('ing:potimarron', 'Légumes & herbes'),
  ('ing:radis rave', 'Légumes & herbes'),
  ('ing:roquette', 'Légumes & herbes'),
  ('ing:tomates sechees', 'Légumes & herbes'),
  ('ing:zeste de citron vert', 'Légumes & herbes'),
  ('ing:chataignes', 'Épicerie'),
  ('ing:compotee d''oignons rouges', 'Épicerie'),
  ('ing:eclats de pistaches', 'Épicerie'),
  ('ing:graine de fenouil', 'Épicerie'),
  ('ing:miel', 'Épicerie'),
  ('ing:noisettes grillees', 'Épicerie'),
  ('ing:noisettes truffees', 'Épicerie'),
  ('ing:noix', 'Épicerie'),
  ('ing:oeuf', 'Épicerie'),
  ('ing:oignons frits', 'Épicerie'),
  ('ing:olives', 'Épicerie'),
  ('ing:pickles oignons rouges', 'Épicerie'),
  ('ing:piment', 'Épicerie'),
  ('ing:poivre de sichuan', 'Épicerie'),
  ('ing:poivrons gouttes', 'Épicerie')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
