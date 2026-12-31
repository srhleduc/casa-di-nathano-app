-- Panier moyen : montants par jour de service, origine et mode de service.
-- Déjà joué en base le 31/12/2026.
create table if not exists public.sales_by_source_daily (
  restaurant_id text not null,
  date date not null,
  source text not null check (source in ('click_and_collect','sat','equipe')),
  service text not null check (service in ('sur_place','a_emporter','livraison')),
  orders_count integer not null,
  total_amount numeric(10,2) not null,
  primary key (restaurant_id, date, source, service)
);
alter table public.sales_by_source_daily enable row level security;
revoke all on public.sales_by_source_daily from anon, authenticated;
grant select on public.sales_by_source_daily to authenticated;
drop policy if exists "sales_by_source_daily_select_manager" on public.sales_by_source_daily;
create policy "sales_by_source_daily_select_manager" on public.sales_by_source_daily
  for select to authenticated using (is_manager());

select cron.schedule('sales-by-source-daily', '45 3 * * *', $job$
  insert into public.sales_by_source_daily (restaurant_id, date, source, service, orders_count, total_amount)
  select o.restaurant_id,
         greatest(date(o.created_at), o.scheduled_for),
         case
           when o.items @> '[{"source":"click_and_collect"}]' then 'click_and_collect'
           when o.items @> '[{"source":"sat"}]' then 'sat'
           else 'equipe'
         end,
         case
           when o.service_type ilike '%livraison%' or o.delivery_address is not null then 'livraison'
           when o.service_type ilike '%sur place%' then 'sur_place'
           else 'a_emporter'
         end,
         count(*),
         coalesce(sum(o.total), 0)
  from public.orders o
  where date(o.created_at) < current_date
    and (o.scheduled_for is null or o.scheduled_for < current_date)
    and o.is_test = false
  group by 1, 2, 3, 4
  on conflict (restaurant_id, date, source, service) do update set
    orders_count = excluded.orders_count,
    total_amount = excluded.total_amount;
$job$);
