create table xern_private.owner_stock_requests(request_id uuid primary key, result jsonb not null);
revoke all on xern_private.owner_stock_requests from public,anon,authenticated;

create function xern_private.owner_adjust_stock(p_request uuid,p_action text,p_symbol text,p_amount bigint,p_username text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target uuid; quote public.stock_quotes; holding public.holdings; d jsonb; res jsonb;
  delta bigint; basis numeric; current_supply numeric; sym text:=upper(btrim(p_symbol));
begin
  if not xern_private.xern_is_owner() then return xern_private.fail('Owner permission required'); end if;
  if p_request is null or p_action is null or p_action not in ('price','give','remove') or
     p_amount is null or p_amount not between 1 and 1000000000 or (p_action='price' and p_amount>100000000)
     then return xern_private.fail('Invalid action or amount'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,0));
  select result into res from xern_private.owner_stock_requests where request_id=p_request;
  if found then return res; end if;
  if p_action<>'price' then
    select id into target from public.profiles where lower(username)=lower(btrim(p_username)) for update;
    if not found then return xern_private.fail('Player not found'); end if;
  end if;
  select * into quote from public.stock_quotes where symbol=sym for update;
  if not found then return xern_private.fail('Stock not found'); end if;
  if p_action='price' then
    select coalesce(sum(shares),0) into current_supply from public.holdings where symbol=sym;
    update xern_private.stock_liquidity set supply=current_supply,anchor_supply=current_supply,
      anchor_price=p_amount,last_price=p_amount,depth=0 where symbol=sym;
    update public.stock_quotes set price=p_amount where symbol=sym;
    insert into public.stock_history(symbol,price) values(sym,p_amount);
    insert into xern_private.stock_movements values(sym,p_amount-quote.price)
      on conflict(symbol) do update set total=stock_movements.total+excluded.total;
  else
    select * into holding from public.holdings where owner_id=target and symbol=sym;
    if p_action='remove' and coalesce(holding.shares,0)<p_amount then return xern_private.fail('Player has too few shares'); end if;
    d:=xern_private.stock_flat_quote(target,sym,'buy',1);
    delta:=case when p_action='give' then p_amount else -p_amount end;
    basis:=(d->>'basis_value')::numeric;
    if delta>0 then
      insert into public.holdings(owner_id,symbol,shares,cost) values(target,sym,delta,0)
        on conflict(owner_id,symbol) do update set shares=holdings.shares+excluded.shares;
      basis:=basis+delta*quote.price;
    else
      update public.holdings set shares=shares+delta,cost=floor(cost::numeric*(shares+delta)/shares)
        where owner_id=target and symbol=sym;
      basis:=basis*(holding.shares+delta)/holding.shares;
    end if;
    insert into xern_private.stock_position_basis values(target,sym,basis,(d->>'other_index')::numeric)
      on conflict(owner_id,symbol) do update set basis_value=excluded.basis_value,other_index=excluded.other_index;
    update xern_private.stock_liquidity set supply=stock_liquidity.supply+delta,anchor_supply=anchor_supply+delta where symbol=sym;
  end if;
  res:=jsonb_build_object('ok',true,'symbol',sym,'action',p_action,'amount',p_amount);
  insert into xern_private.owner_stock_requests values(p_request,res);
  return res;
end $$;
create function public.owner_adjust_stock(p_request uuid,p_action text,p_symbol text,p_amount bigint,p_username text)
returns jsonb language sql set search_path='' as $$select xern_private.owner_adjust_stock(p_request,p_action,p_symbol,p_amount,p_username)$$;
revoke all on function public.owner_adjust_stock(uuid,text,text,bigint,text),xern_private.owner_adjust_stock(uuid,text,text,bigint,text) from public,anon;
grant execute on function public.owner_adjust_stock(uuid,text,text,bigint,text),xern_private.owner_adjust_stock(uuid,text,text,bigint,text) to authenticated;
