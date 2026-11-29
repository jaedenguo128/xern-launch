-- At the UTC close, credit the day that just ended. The ledger and wallets
-- change together, and the unique (owner_id,day) key makes retries safe.
create function xern_private.pay_daily_stock_dividends() returns void
language sql set search_path='' as $$
  with totals as (
    select h.owner_id, floor(sum(h.shares::numeric*q.price)/200)::bigint as amount
    from public.holdings h join public.stock_quotes q using(symbol)
    where h.shares>0 group by h.owner_id
  ), credited as (
    insert into public.stock_dividend_payouts(owner_id,day,amount)
    select owner_id,(now() at time zone 'UTC')::date-1,amount from totals
    where amount>0 order by owner_id
    on conflict(owner_id,day) do nothing
    returning owner_id,amount
  )
  update public.profiles p set money=p.money+c.amount
  from credited c where p.id=c.owner_id
$$;
revoke all on function xern_private.pay_daily_stock_dividends() from public,anon,authenticated;

-- Old clients can still poll this endpoint. Settlement belongs to the scheduler.
create or replace function xern_private.stock_claim_dividends() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ok',true,'paid',0,'money',p.money,
    'yesterday',coalesce(d.amount,0))
  from public.profiles p left join public.stock_dividend_payouts d
    on d.owner_id=p.id and d.day=(now() at time zone 'UTC')::date-1
  where p.id=xern_private.player()
$$;
select cron.schedule('xern-v2-daily-stock-dividends','0 0 * * *','select xern_private.pay_daily_stock_dividends()');
