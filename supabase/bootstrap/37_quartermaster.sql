create table xern_private.quartermaster (
 owner_id uuid primary key references public.profiles(id) on delete cascade,
 stage integer not null default 1 check(stage between 1 and 6),
 frequency text not null, island integer not null, equipped boolean not null default false
);
alter table xern_private.quartermaster enable row level security;
revoke all on xern_private.quartermaster from public,anon,authenticated;

create function xern_private.quartermaster_action(p_action text,p_answer text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=xern_private.player(); q xern_private.quartermaster; tip text:=''; wallet bigint;
 target text; xy integer[];
begin
 if p_action='compass' then
   insert into xern_private.quartermaster(owner_id,frequency,island)
   values(uid,concat(1+floor(random()*7)::int,1+floor(random()*7)::int,1+floor(random()*7)::int),floor(random()*3)::int)
   on conflict do nothing;
 end if;
 select * into q from xern_private.quartermaster where owner_id=uid for update;
 if not found then return jsonb_build_object('stage',0,'equipped',false); end if;
 target:=(array['plot:4794:552','plot:6443:1223','plot:3978:132'])[q.island+1];
 if p_action='ridge' and q.stage=1 then q.stage:=2;
 elsif p_action='tune' and q.stage=2 then
   if p_answer=q.frequency then q.stage:=3;else tip:='Only static. Listen to the three lamps again.';end if;
 elsif p_action='inspect' and q.stage=3 then
   xy:=xern_private.plot_coordinates(p_answer);
   if xy is not null and xern_private.plot_distance(p_answer,target)<=36 then q.stage:=4;
   else tip:='No hatch here. Compare the shore with the sketch.';end if;
 elsif p_action='unlock' and q.stage=4 then
   if p_answer='N' then q.stage:=5;else tip:='The latch holds. Remember what the merchant tapped.';end if;
 elsif p_action='claim' and q.stage=5 then
   update public.profiles set money=money+250000 where id=uid returning money into wallet;
   q.stage:=6;
 elsif q.stage=6 and p_action in ('equip','unequip') then q.equipped:=p_action='equip';
 end if;
 if p_action<>'status' then
   update xern_private.quartermaster set stage=q.stage,equipped=q.equipped where owner_id=uid
     and (stage,equipped) is distinct from (q.stage,q.equipped);
 end if;
 return jsonb_build_object('stage',q.stage,'equipped',q.equipped,'tip',tip,'money',wallet,
 'frequency',case when q.stage>=2 then q.frequency end,'island',case when q.stage>=3 then q.island end);
end $$;
create function public.quartermaster_action(p_action text,p_answer text default '') returns jsonb
language sql set search_path='' as $$select xern_private.quartermaster_action(p_action,p_answer)$$;
revoke all on function public.quartermaster_action(text,text),xern_private.quartermaster_action(text,text) from public,anon;
grant execute on function public.quartermaster_action(text,text),xern_private.quartermaster_action(text,text) to authenticated;
notify pgrst,'reload schema';
create function xern_private.colony_display_title(p_owner uuid) returns text
language sql stable security definer set search_path='' as $$
 select 'Quartermaster’s Lantern' from xern_private.quartermaster where owner_id=p_owner and equipped and stage=6
$$;
revoke all on function xern_private.colony_display_title(uuid) from public,anon;
grant execute on function xern_private.colony_display_title(uuid) to authenticated;
create or replace function public.colony_hut_stats(p_owner uuid) returns jsonb language sql stable set search_path='' as $$
 select xern_private.colony_hut_stats(p_owner)||jsonb_build_object('title',xern_private.colony_display_title(p_owner))
$$;
create or replace function xern_private.colony_hut_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform xern_private.player();
  return coalesce((select jsonb_agg(jsonb_build_object('id',h.owner_id,'name',p.username,
      'lantern',coalesce(g.equipped,false),'plot',h.plot_key,'troops',coalesce(t.n,0)) order by h.owner_id)
    from xern_private.colony_huts h join public.profiles p on p.id=h.owner_id
    left join xern_private.quartermaster g on g.owner_id=h.owner_id
    left join (select owner_id,sum(unit_count) n from public.team_units where unit_count>0 group by owner_id) t on t.owner_id=h.owner_id
    where exists(select from public.land_claims c where c.owner_id=h.owner_id)), '[]'::jsonb);
end
$$;
