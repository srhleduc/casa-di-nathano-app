-- =====================================================================
-- LISTE QUIMPERLÉ — liste quotidienne de ce qui manque à Casa Di Luigi
-- (Quimperlé) pour le lendemain ; Riec (où tout est stocké et produit)
-- la prépare ensuite.
--
-- - order_list_lines    : la liste en cours (une ligne par produit demandé,
--                         avec sa quantité). Partagée entre Quimperlé (qui la
--                         remplit) et Riec (qui la lit et coche), donc SANS
--                         restaurant_id : tout compte authentifié lit/écrit,
--                         comme les tables appro_*.
-- - order_list_products : produits fixes qui ne viennent ni d'une recette ni du
--                         menu (ménage : lavettes, serpillères…). Éditable par
--                         la Direction.
-- - order_list_hidden   : produits du catalogue (ingrédients / articles du
--                         menu) que la Direction masque de la liste.
-- - ingredients.list_category : rayon d'un ingrédient dans la liste (Base,
--                         Viandes, Fromages…). Vide = « Autres ingrédients ».
--
-- Le catalogue proposé est calculé par l'app à partir des recettes des pizzas
-- (pizza_ingredients) et des articles du menu : ajouter/retirer une pizza ou
-- un produit met la liste à jour sans rien refaire ici.
--
-- À exécuter une fois dans Supabase → SQL Editor (idempotent : relançable).
-- =====================================================================

alter table ingredients add column if not exists list_category text;

create table if not exists order_list_lines (
  key text primary key, -- 'ing:<uuid>' | 'menu:<id>' | 'prod:<uuid>' | 'manual:<uuid>'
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

alter table order_list_lines enable row level security;
alter table order_list_products enable row level security;
alter table order_list_hidden enable row level security;

drop policy if exists "order_list_lines_all" on order_list_lines;
create policy "order_list_lines_all" on order_list_lines for all to authenticated using (true) with check (true);

drop policy if exists "order_list_products_select" on order_list_products;
drop policy if exists "order_list_products_write" on order_list_products;
create policy "order_list_products_select" on order_list_products for select to authenticated using (true);
create policy "order_list_products_write" on order_list_products for all to authenticated using (is_manager()) with check (is_manager());

drop policy if exists "order_list_hidden_select" on order_list_hidden;
drop policy if exists "order_list_hidden_write" on order_list_hidden;
create policy "order_list_hidden_select" on order_list_hidden for select to authenticated using (true);
create policy "order_list_hidden_write" on order_list_hidden for all to authenticated using (is_manager()) with check (is_manager());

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

-- Rayons de départ des ingrédients existants (uniquement ceux sans rayon : on
-- n'écrase jamais un choix déjà fait). Ajustable ensuite depuis la liste.
update ingredients set list_category = 'Base'
  where list_category is null and name in ('Tomate', 'Crème', 'Crème de citron', 'Crème de pistache', 'Crème de poireaux');
update ingredients set list_category = 'Huiles'
  where list_category is null and name in ('Huile de basilic', 'Huile de gingembre', 'Huile de mandarine');
update ingredients set list_category = 'Viandes'
  where list_category is null and name in ('Guanciale', 'Jambon blanc', 'Jambon de Parme', 'Lard fumé', 'Merguez', 'Mortadella', 'Nduja', 'Saumon', 'Spianata piccante', 'Viande hachée');
update ingredients set list_category = 'Fromages'
  where list_category is null and name in ('Chèvre', 'Copeaux de parmesan', 'Fior di latte', 'Gorgonzola', 'Parmesan', 'Scarmorza fumée', 'Stracciatella', 'Taleggio');
update ingredients set list_category = 'Légumes & herbes'
  where list_category is null and name in ('Ail', 'Basilic', 'Champignons', 'Courgettes', 'Fleurs alpines', 'Origan', 'Pommes de terre', 'Roquette', 'Thym', 'Tomates cerises', 'Zeste de citron vert');
update ingredients set list_category = 'Épicerie'
  where list_category is null and name in ('Éclats de pistaches', 'Graine de fenouil', 'Jaune d''oeuf', 'Miel', 'Noix', 'Oeuf', 'Oignons frits', 'Olives', 'Piment', 'Pickles oignons rouges', 'Poivre de sichuan');
update ingredients set list_category = 'Emballages'
  where list_category is null and name in ('Boite');

-- La pâte est faite à Riec : eau et farines n'ont pas à figurer dans la liste.
insert into order_list_hidden (key)
select 'ing:' || id from ingredients where name in ('Eau', 'Farine', 'Farines graines')
on conflict (key) do nothing;

notify pgrst, 'reload schema';
