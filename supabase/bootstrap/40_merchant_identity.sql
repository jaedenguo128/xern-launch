alter table xern_private.quartermaster drop constraint quartermaster_stage_check, add constraint quartermaster_stage_check check(stage between 0 and 6);
create or replace function xern_private.quartermaster_action(p_action text,p_answer text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=xern_private.player(); q xern_private.quartermaster; tip text:=''; wallet bigint;
 target text; xy integer[];
begin
 if p_action='compass' and lower(btrim(coalesce(p_answer,'')))='north' then
   insert into xern_private.quartermaster(owner_id,stage,frequency,island)
   values(uid,0,concat(1+floor(random()*7)::int,1+floor(random()*7)::int,1+floor(random()*7)::int),floor(random()*3)::int)
   on conflict do nothing;
 end if;
 select * into q from xern_private.quartermaster where owner_id=uid for update;
 if not found then return jsonb_build_object('stage',0,'equipped',false); end if;
 target:=(array['plot:4794:552','plot:6443:1223','plot:3978:132'])[q.island+1];
 if p_action='identity' and q.stage=0 then
   if btrim(regexp_replace(lower(coalesce(p_answer,'')), '[[:space:]]+', ' ', 'g'))='zhang liang' then q.stage:=1;end if;
 elsif p_action='ridge' and q.stage=1 then q.stage:=2;
 elsif p_action='tune' and q.stage=2 then
   if p_answer=q.frequency then q.stage:=3;else tip:='Only static. Listen to the three lamps again.';end if;
 elsif p_action='inspect' and q.stage=3 then
   xy:=xern_private.plot_coordinates(p_answer);
   if xy is not null and xern_private.plot_distance(p_answer,target)<=36 then q.stage:=4;
   else tip:='No hatch here. Compare the shore with the sketch.';end if;
 elsif p_action='unlock' and q.stage=4 then
   if p_answer='N' then q.stage:=5;else tip:='The latch holds. Remember what the merchant tapped.';end if;
 elsif p_action='claim' and q.stage=5 then
   update public.profiles set money=money+100000 where id=uid returning money into wallet;
   q.stage:=6;
 elsif q.stage=6 and p_action in ('equip','unequip') then q.equipped:=p_action='equip';
 end if;
 if p_action<>'status' then
   update xern_private.quartermaster set stage=q.stage,equipped=q.equipped where owner_id=uid
     and (stage,equipped) is distinct from (q.stage,q.equipped);
 end if;
 return jsonb_build_object('stage',q.stage,'identity_pending',q.stage=0,'equipped',q.equipped,'tip',tip,'money',wallet,
 'frequency',case when q.stage>=2 then q.frequency end,'island',case when q.stage>=3 then q.island end);
end $$;
notify pgrst,'reload schema';
