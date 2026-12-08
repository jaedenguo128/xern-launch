create function xern_private.owner_stock_view(p_username text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare target uuid;
begin
  if not xern_private.xern_is_owner() then return xern_private.fail('Owner permission required'); end if;
  if p_username is null then
    return jsonb_build_object('players',(select coalesce(jsonb_agg(username order by lower(username),id),'[]') from public.profiles));
  end if;
  select id into target from public.profiles where username=p_username;
  if not found then return xern_private.fail('Player not found'); end if;
  return jsonb_build_object('holdings',(select coalesce(jsonb_agg(jsonb_build_object(
    'symbol',h.symbol,'name',q.name,'shares',h.shares::text) order by h.symbol),'[]')
    from public.holdings h join public.stock_quotes q using(symbol) where h.owner_id=target and h.shares>0));
end $$;
create function public.owner_stock_view(p_username text) returns jsonb
language sql stable set search_path='' as $$select xern_private.owner_stock_view(p_username)$$;
revoke all on function xern_private.owner_stock_view(text),public.owner_stock_view(text) from public,anon;
grant execute on function xern_private.owner_stock_view(text),public.owner_stock_view(text) to authenticated;
