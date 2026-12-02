create or replace function xern_private.warfare_market_slots() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ok',true,
    'capacity',(select case when count(*)=0 then 0 else 1+count(*)/1000 end
                from public.land_claims where owner_id=p.uid),
    'used',(select count(*) from public.warfare_assets
            where owner_id=p.uid and (expires_at is null or expires_at>now())))
  from (select xern_private.player() uid) p
$$;
