-- Bouton « i » sur chaque commande : savoir QUI a saisi la commande (l'équipe ou
-- un client en autonomie). L'heure et le jour de saisie sont déjà dans
-- orders.created_at ; seule l'origine manquait.
--
-- Valeurs : 'team' (saisie par l'équipe) | 'client' (borne, /sat à table,
-- click & collect, livraison) | NULL (commande antérieure à cette migration,
-- origine inconnue — le bouton « i » l'indique).
--
-- Le code applicatif renseigne la colonne pour la borne, le /sat et l'équipe.
-- Le click & collect et la livraison passent par des fonctions SQL
-- (create_takeaway_order / create_delivery_order) qu'on ne touche pas : un
-- trigger sur order_commitments (créé dans la même transaction que la commande)
-- marque la commande comme « client ».
--
-- Additif, non cassant. À coller dans Supabase → SQL Editor AVANT de déployer
-- le code qui s'en sert (sans la colonne, l'app enregistre quand même les
-- commandes, simplement sans l'origine).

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
