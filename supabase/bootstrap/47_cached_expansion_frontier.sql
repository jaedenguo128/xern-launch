alter table xern_private.exploration_candidates add column frontier boolean;
create index exploration_frontier_dirty on xern_private.exploration_candidates(unit_id) where frontier is null;
create index exploration_frontier_order on xern_private.exploration_candidates(unit_id,priority,tie,plot_key) where frontier;

-- Ownership changes affect eligibility only for the changed cell and its four neighbors.
create function xern_private.invalidate_frontier(p_key text,p_owner uuid) returns void
language plpgsql set search_path='' as $$
declare xy integer[]:=xern_private.plot_coordinates(p_key);
begin
  if xy is null then return; end if;
  update xern_private.exploration_candidates c set frontier=null
   from public.team_units u
   where u.owner_id=p_owner and u.id=c.unit_id and c.frontier is not null
     and c.plot_key=any(array[p_key,
       format('plot:%s:%s',xy[1]-1,xy[2]),format('plot:%s:%s',xy[1]+1,xy[2]),
       format('plot:%s:%s',xy[1],xy[2]-1),format('plot:%s:%s',xy[1],xy[2]+1)]);
end $$;
create function xern_private.land_frontier_changed() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if (old.owner_id,old.country_key) is not distinct from (new.owner_id,new.country_key) then return null; end if;
  end if;
  if tg_op<>'INSERT' then perform xern_private.invalidate_frontier(old.country_key,old.owner_id); end if;
  if tg_op<>'DELETE' then perform xern_private.invalidate_frontier(new.country_key,new.owner_id); end if;
  return null;
end $$;
revoke all on function xern_private.invalidate_frontier(text,uuid),xern_private.land_frontier_changed() from public,anon,authenticated;
create trigger land_frontier_changed after insert or delete or update of owner_id,country_key on public.land_claims
for each row execute function xern_private.land_frontier_changed();

CREATE OR REPLACE FUNCTION xern_private.next_exploration_plot(p_unit_id bigint, p_owner_id uuid, p_anchor text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare center integer[]:=xern_private.plot_coordinates(p_anchor); state xern_private.exploration_rings;
  cached xern_private.exploration_candidate_sets; ring integer; chosen text;
  ring_owned boolean; inner_radius integer; outer_radius integer;
  phase double precision:=mod(hashtextextended(p_unit_id::text,47),6283)/1000.0;
begin
  if center is null then return null; end if;
  insert into xern_private.exploration_rings(unit_id,anchor) values(p_unit_id,p_anchor) on conflict do nothing;
  select * into state from xern_private.exploration_rings where unit_id=p_unit_id;
  ring:=state.radius;
  if state.anchor<>p_anchor then
    ring:=1;
    update xern_private.exploration_rings set anchor=p_anchor,radius=1 where unit_id=p_unit_id;
  end if;
  for attempt in 1..16 loop
    select * into cached from xern_private.exploration_candidate_sets where unit_id=p_unit_id;
    if not found or cached.anchor<>p_anchor or cached.radius<>ring or cached.generator_version<>2 then
      delete from xern_private.exploration_candidates where unit_id=p_unit_id;
      inner_radius:=greatest(0,ring-2);outer_radius:=ring+2;
      insert into xern_private.exploration_candidates(unit_id,plot_key,neighbors,priority,tie)
      with offsets as (
        select dx,dy*direction dy from generate_series(-outer_radius,outer_radius) dx
        cross join lateral generate_series(
          case when dx*dx>inner_radius*inner_radius then 0 else floor(sqrt((inner_radius*inner_radius-dx*dx)::numeric))::integer+1 end,
          floor(sqrt((outer_radius*outer_radius-dx*dx)::numeric))::integer
        ) dy cross join (values(-1),(1)) signs(direction)
        where dy>0 or direction=1
      ), warped as (
        -- Smooth, uneven lobes spread the front outward without completing circles.
        select round(dx*scale)::integer dx,round(dy*scale)::integer dy,dx*dx+dy*dy distance
        from offsets cross join lateral (select atan2(dy::double precision,dx::double precision) angle) a
        cross join lateral (select 1+.13*sin(3*angle+phase)+.09*cos(5*angle-phase) scale) b
      ), candidates as (
        select 'plot:'||(center[1]+dx)||':'||(center[2]+dy) k,
          center[1]+dx x,center[2]+dy y,min(distance) distance
        from warped where center[1]+dx between 0 and 8896 and center[2]+dy between 0 and 2831
        group by dx,dy
      )
      select p_unit_id,k,array(select 'plot:'||nx||':'||ny from (values(x-1,y),(x+1,y),(x,y-1),(x,y+1)) n(nx,ny)
          where nx between 0 and 8896 and ny between 0 and 2831),
        distance+abs(mod(hashtextextended(k||':'||p_unit_id,0),1000))::numeric/1000*greatest(24,ring*10),
        hashtextextended(k||':'||p_unit_id,0) from candidates;
      insert into xern_private.exploration_candidate_sets(unit_id,anchor,radius,generator_version) values(p_unit_id,p_anchor,ring,2)
        on conflict(unit_id) do update set anchor=excluded.anchor,radius=excluded.radius,generator_version=excluded.generator_version;
    end if;
    -- Cache only ownership and adjacency. Diplomacy and terrain are checked live.
    update xern_private.exploration_candidates c set frontier=
      not exists(select from public.land_claims l where l.country_key=c.plot_key and l.owner_id=p_owner_id)
      and exists(select from public.land_claims l where l.country_key=any(c.neighbors) and l.owner_id=p_owner_id)
      where c.unit_id=p_unit_id and c.frontier is null;

    select c.plot_key into chosen from xern_private.exploration_candidates c
    left join lateral (select owner_id from public.land_claims where country_key=c.plot_key offset 0) l on true
    where c.unit_id=p_unit_id and c.frontier
      and (l.owner_id is null or (l.owner_id<>p_owner_id and not xern_private.allied(p_owner_id,l.owner_id)))
      and xern_private.safe_plot(c.plot_key)
    order by c.priority,c.tie,c.plot_key limit 1;
    if chosen is not null then return chosen; end if;
    select exists(select 1 from xern_private.exploration_candidates c join public.land_claims l on l.country_key=c.plot_key
      where c.unit_id=p_unit_id and l.owner_id=p_owner_id) into ring_owned;
    if not ring_owned or ring>=9400 then
      update xern_private.exploration_rings set radius=1 where unit_id=p_unit_id;
      return null;
    end if;
    ring:=ring+1;
    update xern_private.exploration_rings set radius=ring where unit_id=p_unit_id;
  end loop;
  return null;
end
$function$;

-- The frontier order index replaces the previous full-ring ranking index.
drop index xern_private.exploration_candidates_priority;
