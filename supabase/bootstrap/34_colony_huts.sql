create table xern_private.colony_huts (
  owner_id uuid primary key references public.profiles on delete cascade,
  plot_key text not null
);
alter table xern_private.colony_huts enable row level security;
revoke all on xern_private.colony_huts from public,anon,authenticated;
select pg_advisory_xact_lock(18002);
insert into xern_private.colony_huts
select distinct on(owner_id) owner_id,country_key from public.land_claims
order by owner_id,created_at,country_key;

create or replace function xern_private.land_trade(p_action text,p_plot_keys text[],p_plot_names text[]) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=xern_private.player(); player public.profiles; reach integer;
begin
  if p_action is distinct from 'buy' or cardinality(p_plot_keys) is distinct from 20
     or cardinality(p_plot_names) is distinct from 20 or (select count(distinct k) from unnest(p_plot_keys) k)<>20
     or exists(select 1 from unnest(p_plot_keys) k where not xern_private.safe_plot(k)) then return xern_private.fail('invalid_plot'); end if;
  with recursive connected(k) as (
    select p_plot_keys[1] union
    select neighbor from connected c cross join lateral xern_private.plot_neighbors(c.k) neighbor where neighbor=any(p_plot_keys)
  ) select count(*) into reach from connected;
  if reach<>20 then return xern_private.fail('not_connected'); end if;
  perform pg_advisory_xact_lock(18002);
  if xern_private.home_plot(uid) is not null or xern_private.sales_active(uid) then return xern_private.fail('homebase_exists'); end if;
  if exists(select 1 from public.land_claims where country_key=any(p_plot_keys)) then return xern_private.fail('already_owned'); end if;
  select * into player from public.profiles where id=uid for update;
  if player.money<100 then return xern_private.fail('insufficient_funds'); end if;
  insert into public.land_claims(country_key,country_name,owner_id,owner_name,paid)
    select k,left(coalesce(nullif(n,''),'Homebase'),100),uid,player.username,5 from unnest(p_plot_keys,p_plot_names) p(k,n);
  insert into xern_private.colony_huts(owner_id,plot_key) values(uid,p_plot_keys[1])
    on conflict(owner_id) do update set plot_key=excluded.plot_key;
  update public.profiles set money=money-100,income_at=now() where id=uid returning money into player.money;
  update public.team_units set stationed_plot_key=p_plot_keys[1] where owner_id=uid and unit_count>0;
  insert into public.warfare_marches(unit_id,owner_id,current_plot_key,active,mode)
    select id,uid,p_plot_keys[1],true,'explore' from public.team_units where owner_id=uid and unit_count>0
    on conflict(unit_id) do update set current_plot_key=excluded.current_plot_key,active=true,mode='explore',target_plot_key=null,last_step_at=now();
  return jsonb_build_object('ok',true,'money',player.money);
end
$$;


create function xern_private.colony_hut_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform xern_private.player();
  return coalesce((select jsonb_agg(jsonb_build_object('id',h.owner_id,'name',p.username,
      'plot',h.plot_key,'troops',coalesce(t.n,0)) order by h.owner_id)
    from xern_private.colony_huts h join public.profiles p on p.id=h.owner_id
    left join (select owner_id,sum(unit_count) n from public.team_units where unit_count>0 group by owner_id) t using(owner_id)
    where exists(select from public.land_claims c where c.owner_id=h.owner_id)), '[]'::jsonb);
end
$$;
create function xern_private.colony_hut_stats(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform xern_private.player();
  if not exists(select from public.land_claims where owner_id=p_owner) then return null; end if;
  return jsonb_build_object('units',coalesce((select jsonb_agg(jsonb_build_array(unit_name,level,unit_count) order by unit_name)
    from public.team_units where owner_id=p_owner and unit_count>0),'[]'::jsonb),
    'equipment',coalesce((select jsonb_agg(jsonb_build_array(kind,n) order by kind) from
      (select kind,count(*) n from public.warfare_assets where owner_id=p_owner and (expires_at is null or expires_at>now()) group by kind) a),'[]'::jsonb));
end
$$;
create function public.colony_hut_list() returns jsonb language sql stable set search_path='' as $$select xern_private.colony_hut_list()$$;
create function public.colony_hut_stats(p_owner uuid) returns jsonb language sql stable set search_path='' as $$select xern_private.colony_hut_stats(p_owner)$$;
revoke all on function public.colony_hut_list(),public.colony_hut_stats(uuid),xern_private.colony_hut_list(),xern_private.colony_hut_stats(uuid) from public,anon;
grant execute on function public.colony_hut_list(),public.colony_hut_stats(uuid),xern_private.colony_hut_list(),xern_private.colony_hut_stats(uuid) to authenticated;
notify pgrst,'reload schema';
