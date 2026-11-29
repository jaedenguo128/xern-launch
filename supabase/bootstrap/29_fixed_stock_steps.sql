-- Set the new grid at the live quote. Keep the old redemption ceiling so
-- switching rules cannot turn a pre-existing demand premium into cash.
select 1 from public.stock_quotes order by symbol for update;
update xern_private.stock_liquidity m
set depth=greatest(0,q.price-(case when q.price<>m.last_price
    then q.price-xern_private.stock_demand_premium(m.supply,m.depth,m.slope)
    else m.anchor_price-xern_private.stock_demand_premium(m.anchor_supply,m.depth,m.slope) end)),
    slope=greatest(1,least(5,floor(q.price*0.05))),
    anchor_supply=m.supply,anchor_price=q.price,last_price=q.price
from public.stock_quotes q where q.symbol=m.symbol;

-- Difference between the current and starting demand tiers. Use total
-- outstanding shares so splitting an order cannot bypass either limit.
create function xern_private.stock_step_offset(quantity numeric, anchor numeric,
  legacy_premium numeric, band numeric)
returns numeric immutable strict language sql set search_path='' as $$
  with starting as (select least(ceil(band/2),legacy_premium) as tier)
  select greatest(0,least(band,tier+floor(greatest(quantity,0)/1000)-floor(anchor/1000)))-tier
  from starting
$$;
revoke all on function xern_private.stock_step_offset(numeric,numeric,numeric,numeric) from public,anon,authenticated;

create or replace function xern_private.stock_flat_quote(p_uid uuid,p_symbol text,p_side text,p_amount bigint)
returns jsonb language plpgsql stable set search_path='' as $$
declare q public.stock_quotes; m xern_private.stock_liquidity; h public.holdings;
  position xern_private.stock_position_basis; wallet bigint; others numeric; basis numeric;
  new_supply numeric; next_price numeric; reference numeric; unit_price numeric; value numeric; maximum bigint;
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
    m.slope:=greatest(1,least(5,floor(q.price*0.05))); -- total band in Xergs
    m.last_price:=q.price;
  end if;
  if q.price<>m.last_price then
    m.anchor_price:=q.price-xern_private.stock_step_offset(m.supply,m.anchor_supply,m.depth,m.slope);
  end if;
  reference:=m.anchor_price-m.depth;
  others:=coalesce((select total from xern_private.stock_movements where symbol=p_symbol),0)-
    coalesce((select total from xern_private.stock_player_impact where owner_id=p_uid and symbol=p_symbol),0);
  select * into position from xern_private.stock_position_basis where owner_id=p_uid and symbol=p_symbol;
  basis:=case when found then position.basis_value+coalesce(h.shares,0)*(others-position.other_index) else coalesce(h.cost,0) end;
  new_supply:=m.supply+case p_side when 'buy' then p_amount else -p_amount end;
  next_price:=greatest(1,least(100000000,m.anchor_price+
    xern_private.stock_step_offset(new_supply,m.anchor_supply,m.depth,m.slope)));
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


-- Independent gentle server moves: 35% chance per stock per scheduled tick.
create or replace function xern_private.stock_market_tick() returns void language plpgsql set search_path='' as $$
begin
  perform 1 from public.stock_quotes order by symbol for update;
  with previous as materialized (select symbol,price from public.stock_quotes),
  changes as (
    update public.stock_quotes q set price=case when random()<.35 then greatest(1,least(100000000,q.price+(case when random()<.5 then -1 else 1 end))) else q.price end,
      price_24h=coalesce((select h.price from public.stock_history h where h.symbol=q.symbol
        and h.created_at<=now()-interval '1 day' order by h.created_at desc limit 1),q.base_price)
    from previous where previous.symbol=q.symbol
    returning q.symbol,q.price,q.price-previous.price as change
  ), movements as (
    insert into xern_private.stock_movements(symbol,total) select symbol,change from changes
    on conflict(symbol) do update set total=stock_movements.total+excluded.total
    returning symbol
  ) insert into public.stock_history(symbol,price) select symbol,price from changes;
  delete from public.stock_history where created_at<now()-interval '7 days';
  delete from xern_private.signup_limits where window_at<now()-interval '1 day';
end
$$;
notify pgrst,'reload schema';
