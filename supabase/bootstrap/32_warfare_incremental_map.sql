-- The primary key already serves ordered map pages. The wider copy stored
-- every claim's display metadata a second time.
drop index if exists public.land_claims_map_page;

create table xern_private.map_change_head (id boolean primary key check(id), revision bigint not null);
insert into xern_private.map_change_head values(true,0);
create table xern_private.map_change_ring (slot integer primary key, revision bigint not null, keys text[]);
revoke all on xern_private.map_change_head,xern_private.map_change_ring from public,anon,authenticated;
alter table xern_private.map_change_head enable row level security;
alter table xern_private.map_change_ring enable row level security;

create function xern_private.record_map_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare rev bigint; additions text[];
begin
  if tg_op='INSERT' then
    select array_agg(country_key) into additions from (select country_key from changed limit 257) x;
    if additions is null then return null; end if;
    if cardinality(additions)>256 then additions:=null; end if;
  elsif tg_op in ('DELETE','UPDATE') then
    if not exists(select 1 from changed) then return null; end if;
  end if;
  update xern_private.map_change_head set revision=revision+1 where id returning revision into rev;
  insert into xern_private.map_change_ring values((rev%128)::integer,rev,additions)
  on conflict(slot) do update set revision=excluded.revision,keys=excluded.keys;
  return null;
end
$$;
revoke all on function xern_private.record_map_change() from public,anon,authenticated;
create trigger map_add after insert on public.land_claims referencing new table as changed for each statement execute function xern_private.record_map_change();
create trigger map_update after update on public.land_claims referencing new table as changed for each statement execute function xern_private.record_map_change();
create trigger map_remove after delete on public.land_claims referencing old table as changed for each statement execute function xern_private.record_map_change();
create trigger map_clear after truncate on public.land_claims for each statement execute function xern_private.record_map_change();

create function xern_private.warfare_map_delta(p_since bigint) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rev bigint; rows jsonb;
begin
  perform xern_private.player();
  select revision into rev from xern_private.map_change_head where id;
  if p_since is null or p_since<0 or p_since>rev or rev-p_since>128 or
    exists(select from xern_private.map_change_ring where revision>p_since and keys is null) then
    return jsonb_build_object('reset',true,'revision',rev);
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(c.country_key,c.owner_id,c.owner_name,c.paid,c.area_km2,c.country_name) order by c.country_key),'[]') into rows
  from (select distinct unnest(keys) k from xern_private.map_change_ring where revision>p_since) x
  join public.land_claims c on c.country_key=x.k;
  return jsonb_build_object('revision',rev,'plots',rows);
end
$$;
revoke all on function xern_private.warfare_map_delta(bigint) from public,anon;
grant execute on function xern_private.warfare_map_delta(bigint) to authenticated;
create function public.warfare_map_delta(p_since bigint) returns jsonb
language sql stable set search_path='' as $$select xern_private.warfare_map_delta(p_since)$$;
revoke all on function public.warfare_map_delta(bigint) from public,anon;
grant execute on function public.warfare_map_delta(bigint) to authenticated;

-- Read revision and first page from the same statement snapshot.
create function xern_private.map_first_revision() returns bigint language sql stable security definer set search_path='' as $$
 select revision from xern_private.map_change_head where id and xern_private.player() is not null
$$;
revoke all on function xern_private.map_first_revision() from public,anon;
grant execute on function xern_private.map_first_revision() to authenticated;
create or replace function public.warfare_map_page(p_after text default null,p_limit integer default 10000)
returns jsonb language sql stable set search_path='' as $$
 select xern_private.warfare_map_page(p_after,p_limit) ||
 case when p_after is null then jsonb_build_object('revision',xern_private.map_first_revision()) else '{}'::jsonb end
$$;
notify pgrst,'reload schema';
