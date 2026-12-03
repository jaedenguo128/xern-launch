create or replace function xern_private.stock_flat_quote(p_uid uuid,p_symbol text,p_side text,p_amount bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare q public.stock_quotes; m xern_private.stock_liquidity; h public.holdings;
  position xern_private.stock_position_basis; wallet bigint; others numeric; basis numeric;
  raw_price numeric; new_supply numeric; next_price numeric; reference numeric; unit_price numeric; value numeric; maximum bigint;
begin
  if p_amount is null or p_amount not between 1 and 1000000000 or p_side is null or p_side not in ('buy','sell') then
    return xern_private.fail('Enter a positive whole number of shares');
  end if;
  select * into q from public.stock_quotes where symbol=p_symbol;
  if not found then return xern_private.fail('Unknown stock'); end if;
  select money into wallet from public.profiles where id=p_uid;
  select * into h from public.holdings where owner_id=p_uid and symbol=p_symbol;
  select * into m from xern_private.stock_liquidity where symbol=p_symbol;
  if not found then
    select coalesce(sum(shares),0) into m.supply from public.holdings where symbol=p_symbol;
    m.anchor_supply:=m.supply;
    m.anchor_price:=q.price;
    m.depth:=0; -- inherited demand premium at the anchor
    m.slope:=1;
    m.last_price:=q.price;
  end if;
  if q.price<>m.last_price then
    m.anchor_price:=q.price-(m.supply-m.anchor_supply);
  end if;
  reference:=m.anchor_price-m.depth;
  others:=coalesce((select total from xern_private.stock_movements where symbol=p_symbol),0)-
    coalesce((select total from xern_private.stock_player_impact where owner_id=p_uid and symbol=p_symbol),0);
  select * into position from xern_private.stock_position_basis where owner_id=p_uid and symbol=p_symbol;
  basis:=case when found then position.basis_value+coalesce(h.shares,0)*(others-position.other_index) else coalesce(h.cost,0) end;
  new_supply:=m.supply+case p_side when 'buy' then p_amount else -p_amount end;
  raw_price:=m.anchor_price+(m.supply-m.anchor_supply)+
    case p_side when 'buy' then least(p_amount,100) else -least(p_amount,100) end;
  next_price:=greatest(1,least(100000000,raw_price));
  reference:=least(reference,q.price,next_price);
  m.anchor_price:=next_price;
  m.anchor_supply:=new_supply-(raw_price-next_price);
  m.depth:=next_price-reference;
  if p_side='buy' then
    unit_price:=q.price;
    maximum:=least(1000000000,floor(wallet/q.price))::bigint;
  else
    -- Every buy pays at least the protected reference. Capping redemption
    -- there prevents trading-only profit for any partition of orders/accounts.
    -- Preserve the existing holder's basis protection and guarantee a positive bid.
    unit_price:=greatest(1,least(100000000,reference,floor(basis/nullif(h.shares,0))));
    maximum:=least(1000000000,floor(coalesce(h.shares,0)))::bigint;
  end if;
  value:=unit_price*p_amount;
  return jsonb_build_object('ok',true,'value',value,'unit_price',unit_price,'shares',p_amount,
    'price',next_price,'can_trade',value<=9007199254740991 and case p_side when 'buy' then value<=wallet else p_amount<=coalesce(h.shares,0) and new_supply>=0 end,
    'affordable_shares',maximum,'movement',next_price-q.price,'other_index',others,'basis_value',basis,'supply',new_supply,
    'anchor_supply',m.anchor_supply,'anchor_price',m.anchor_price,'slope',m.slope,'depth',m.depth);
end
$$;



-- Initialize only holdings that predate position accounting.
select 1 from public.stock_quotes order by symbol for update;
insert into xern_private.stock_position_basis(owner_id,symbol,basis_value,other_index)
select h.owner_id,h.symbol,h.cost,coalesce(m.total,0)-coalesce(i.total,0)
from public.holdings h left join xern_private.stock_movements m using(symbol)
left join xern_private.stock_player_impact i using(owner_id,symbol)
where h.shares>0 on conflict(owner_id,symbol) do nothing;

create view xern_private.stock_dividend_values as
select h.owner_id,sum(greatest(0,coalesce(b.basis_value+h.shares::numeric*
  (coalesce(m.total,0)-coalesce(i.total,0)-b.other_index),h.cost))) as basis
from public.holdings h left join xern_private.stock_movements m using(symbol)
left join xern_private.stock_player_impact i using(owner_id,symbol)
left join xern_private.stock_position_basis b using(owner_id,symbol)
where h.shares>0 group by h.owner_id;
revoke all on xern_private.stock_dividend_values from public,anon,authenticated;
create or replace function xern_private.pay_daily_stock_dividends() returns void
language sql set search_path='' as $$
  with totals as (
    select owner_id,floor(basis/200)::bigint as amount from xern_private.stock_dividend_values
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
    'dividend_basis',floor(coalesce(v.basis,0)),'yesterday',coalesce(d.amount,0))
  from public.profiles p left join xern_private.stock_dividend_values v on v.owner_id=p.id left join public.stock_dividend_payouts d
    on d.owner_id=p.id and d.day=(now() at time zone 'UTC')::date-1
  where p.id=xern_private.player()
$$;
