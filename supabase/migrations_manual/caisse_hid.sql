-- Envoi des commandes vers la caisse SumUp via le boîtier ESP32 (clavier / lecteur
-- de codes-barres USB simulé).
--
-- Principe : l'équipe touche « € Envoyer en caisse » sur une commande ; l'app
-- met les codes-barres des articles dans une file d'attente ; le boîtier (un
-- par restaurant, branché à l'iPad de caisse) interroge cette file, tape les
-- codes comme un lecteur, puis confirme. Aucune API SumUp.
--
-- 100 % ADDITIF : aucune table, colonne ou fonction existante n'est modifiée
-- (hormis deux colonnes nullables ajoutées à `orders` et une à `restaurants`).
-- INACTIF par défaut : tant que restaurants.caisse_hid_enabled vaut false, ni
-- bouton ni verrou n'apparaissent dans l'app, et toutes les fonctions ci-dessous
-- refusent de travailler. Pour l'instant on ne l'active QUE pour Quimperlé
-- (Casa Di Luigi) ; Riec reste strictement inchangé.
--
-- À JOUER MANUELLEMENT dans l'éditeur SQL Supabase de Casa, après relecture,
-- et de préférence hors service.

-- ------------------------------------------------------------ interrupteur --
alter table restaurants add column if not exists caisse_hid_enabled boolean not null default false;

-- ------------------------------------------------------- colonnes commandes --
-- Date d'envoi en caisse (null = jamais envoyée ou remise sur les écrans).
-- Une commande envoyée disparaît des écrans équipe et apparaît dans la zone
-- « En caisse » tant qu'elle n'est pas encaissée.
alter table orders add column if not exists sent_to_register_at timestamptz;
-- Nombre d'envois vers la caisse (2 ou plus = « envoyée 2 fois »).
alter table orders add column if not exists register_send_count integer not null default 0;

-- ------------------------------------------------- code caisse par produit --
-- Code-barres saisi dans la fiche produit SumUp (champ « Code-barres »). Un
-- code par restaurant et par produit : Riec et Quimperlé sont indépendants.
create table if not exists caisse_codes (
  restaurant_id text not null references restaurants (id),
  item_id text not null,
  code text not null check (code ~ '^[0-9]{1,20}$'),
  primary key (restaurant_id, item_id)
);
alter table caisse_codes enable row level security;
create policy "caisse_codes_select" on caisse_codes for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
create policy "caisse_codes_write" on caisse_codes for all to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager())
  with check (restaurant_id = my_restaurant_id() or is_manager());

-- ------------------------------------------------------ verrou par restaurant --
-- Une seule commande « en caisse » à la fois par restaurant, jusqu'à ce que
-- l'équipe appuie sur « Encaissée ».
create table if not exists caisse_state (
  restaurant_id text primary key references restaurants (id),
  locked_order_id uuid references orders (id) on delete set null,
  locked_at timestamptz
);
alter table caisse_state enable row level security;
create policy "caisse_state_select" on caisse_state for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
-- Écritures uniquement via les fonctions ci-dessous (pas de policy d'écriture).
alter publication supabase_realtime add table caisse_state;

-- ------------------------------------------------ boîtiers et file d'attente --
create table if not exists caisse_appareils (
  id uuid primary key default gen_random_uuid(),
  restaurant_id text not null references restaurants (id),
  nom text not null,
  token_hash text not null unique,      -- sha256 du jeton ; le jeton n'est jamais stocké
  created_at timestamptz not null default now()
);
alter table caisse_appareils enable row level security;  -- aucune policy : accès via fonction uniquement

create table if not exists caisse_commandes (
  id uuid primary key default gen_random_uuid(),
  appareil_id uuid not null references caisse_appareils (id) on delete cascade,
  restaurant_id text not null references restaurants (id),
  order_id uuid references orders (id) on delete set null,
  items jsonb not null,                 -- [{"code":"1231","quantity":2}, ...]
  statut text not null default 'en_attente'
    check (statut in ('en_attente', 'prise', 'tapee', 'expiree', 'annulee')),
  created_at timestamptz not null default now(),
  prise_at timestamptz,
  tapee_at timestamptz
);
create index if not exists caisse_commandes_file_idx on caisse_commandes (appareil_id, statut, created_at);
create index if not exists caisse_commandes_order_idx on caisse_commandes (order_id, created_at desc);
alter table caisse_commandes enable row level security;
create policy "caisse_commandes_select" on caisse_commandes for select to authenticated
  using (restaurant_id = my_restaurant_id() or is_manager());
alter publication supabase_realtime add table caisse_commandes;

revoke all on caisse_appareils, caisse_commandes, caisse_state, caisse_codes from anon;

-- ------------------------------------------------------------ fonctions app --
-- Chaque fonction reprend le restaurant du compte connecté (my_restaurant_id()),
-- jamais un identifiant fourni par le client.

-- Envoie une commande en caisse. Retourne {"ok":true} ou {"erreur":"..."} :
--   desactive | commande_introuvable | verrou | codes_manquants (+ liste) | aucun_boitier
create or replace function caisse_envoyer(p_order_id uuid, p_force boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
  v_order orders%rowtype;
  v_state caisse_state%rowtype;
  v_items jsonb;
  v_missing jsonb;
  v_device uuid;
begin
  if v_rid is null or not coalesce((select caisse_hid_enabled from restaurants where id = v_rid), false) then
    return jsonb_build_object('erreur', 'desactive');
  end if;

  select * into v_order from orders where id = p_order_id and restaurant_id = v_rid for update;
  if not found then return jsonb_build_object('erreur', 'commande_introuvable'); end if;

  insert into caisse_state (restaurant_id) values (v_rid) on conflict do nothing;
  select * into v_state from caisse_state where restaurant_id = v_rid for update;

  -- Verrou : refus si une AUTRE commande est en caisse. Renvoyer la même
  -- commande (p_force) reste possible.
  if v_state.locked_order_id is not null and v_state.locked_order_id <> p_order_id then
    return jsonb_build_object('erreur', 'verrou', 'commande_en_caisse', v_state.locked_order_id);
  end if;

  -- Articles -> codes (une ligne par article, quantité conservée).
  select
    coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'quantity', greatest(coalesce((it->>'qty')::int, 1), 1))) filter (where c.code is not null), '[]'::jsonb),
    coalesce(jsonb_agg(it->>'name') filter (where c.code is null), '[]'::jsonb)
  into v_items, v_missing
  from jsonb_array_elements(v_order.items) as it
  left join caisse_codes c on c.restaurant_id = v_rid and c.item_id = it->>'id';

  if jsonb_array_length(v_missing) > 0 then
    return jsonb_build_object('erreur', 'codes_manquants', 'articles', v_missing);
  end if;

  select id into v_device from caisse_appareils where restaurant_id = v_rid order by created_at limit 1;
  if v_device is null then return jsonb_build_object('erreur', 'aucun_boitier'); end if;

  insert into caisse_commandes (appareil_id, restaurant_id, order_id, items)
  values (v_device, v_rid, p_order_id, v_items);

  update orders set sent_to_register_at = now(), register_send_count = register_send_count + 1 where id = p_order_id;
  update caisse_state set locked_order_id = p_order_id, locked_at = now() where restaurant_id = v_rid;

  return jsonb_build_object('ok', true);
end
$fn$;

-- « Encaissée » : libère le verrou. (L'app passe ensuite la commande en
-- « servie, payée » avec les fonctions existantes, pour que stats et stock
-- restent identiques à un encaissement classique.)
create or replace function caisse_encaissee()
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
begin
  if v_rid is null then return jsonb_build_object('erreur', 'desactive'); end if;
  update caisse_state set locked_order_id = null, locked_at = null where restaurant_id = v_rid;
  return jsonb_build_object('ok', true);
end
$fn$;

-- « Remettre sur les écrans » : annule un envoi par erreur (annule aussi
-- l'envoi s'il n'a pas encore été tapé) et libère le verrou.
create or replace function caisse_annuler(p_order_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_rid text := my_restaurant_id();
begin
  if v_rid is null then return jsonb_build_object('erreur', 'desactive'); end if;
  update caisse_commandes set statut = 'annulee'
   where order_id = p_order_id and restaurant_id = v_rid and statut = 'en_attente';
  update orders set sent_to_register_at = null where id = p_order_id and restaurant_id = v_rid;
  update caisse_state set locked_order_id = null, locked_at = null
   where restaurant_id = v_rid and locked_order_id = p_order_id;
  return jsonb_build_object('ok', true);
end
$fn$;

grant execute on function caisse_envoyer(uuid, boolean), caisse_encaissee(), caisse_annuler(uuid) to authenticated;
revoke execute on function caisse_envoyer(uuid, boolean), caisse_encaissee(), caisse_annuler(uuid) from anon, public;

-- --------------------------------------------------------- fonctions boîtier --
-- Appelées par le boîtier avec son jeton (rôle anon). Le jeton n'est jamais
-- stocké : on compare son sha256.

-- Prend la plus ancienne commande en attente (expire celles de plus de 5 min).
create or replace function caisse_prochaine_commande(p_token text)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_device uuid;
  v_row caisse_commandes%rowtype;
begin
  select id into v_device from caisse_appareils
   where token_hash = encode(sha256(convert_to(p_token, 'utf8')), 'hex');
  if v_device is null then return jsonb_build_object('erreur', 'non_autorise'); end if;

  update caisse_commandes set statut = 'expiree'
   where appareil_id = v_device and statut = 'en_attente' and created_at < now() - interval '5 minutes';

  -- Ménage : l'historique des envois n'a aucun intérêt au-delà de 2 jours.
  delete from caisse_commandes where appareil_id = v_device and created_at < now() - interval '2 days';

  select * into v_row from caisse_commandes
   where appareil_id = v_device and statut = 'en_attente'
   order by created_at limit 1 for update skip locked;
  if not found then return jsonb_build_object('commande', null); end if;

  update caisse_commandes set statut = 'prise', prise_at = now() where id = v_row.id;
  return jsonb_build_object('commande', jsonb_build_object('id', v_row.id, 'items', v_row.items));
end
$fn$;

-- Le boîtier confirme avoir tapé la commande (l'app affiche « Envoyée en caisse ✓ »).
create or replace function caisse_confirmer(p_token text, p_commande_id uuid)
returns jsonb
language plpgsql security definer set search_path = public
as $fn$
declare
  v_device uuid;
begin
  select id into v_device from caisse_appareils
   where token_hash = encode(sha256(convert_to(p_token, 'utf8')), 'hex');
  if v_device is null then return jsonb_build_object('erreur', 'non_autorise'); end if;
  update caisse_commandes set statut = 'tapee', tapee_at = now()
   where id = p_commande_id and appareil_id = v_device;
  return jsonb_build_object('ok', true);
end
$fn$;

revoke execute on function caisse_prochaine_commande(text), caisse_confirmer(text, uuid) from public, authenticated;
grant execute on function caisse_prochaine_commande(text), caisse_confirmer(text, uuid) to anon;

notify pgrst, 'reload schema';

-- ----------------------------------------------------------------- à faire --
-- 1) Créer le boîtier de Quimperlé (jeton à générer hors de ce fichier) :
--      insert into caisse_appareils (restaurant_id, nom, token_hash)
--      values ('quimperle', 'Boîtier Luigi',
--              encode(sha256(convert_to('<JETON SECRET>', 'utf8')), 'hex'));
-- 2) Saisir les codes caisse (un par produit) dans caisse_codes.
-- 3) Activer Quimperlé UNIQUEMENT, hors service :
--      update restaurants set caisse_hid_enabled = true where id = 'quimperle';
