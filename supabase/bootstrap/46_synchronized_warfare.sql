CREATE OR REPLACE FUNCTION xern_private.advance_troops(uid uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare march record; chosen text; previous text; enemy uuid; username text; a bigint[]; d bigint[]; n integer;
  claimed integer:=0; battles integer:=0;
begin
  if not pg_try_advisory_xact_lock(18002) then return jsonb_build_object('ok',true,'claimed',0,'battles',0); end if;
  perform xern_private.battle_tick();
  for march in
    select m.*,u.claim_power,u.unit_count,u.stationed_plot_key,p.team_buff_expires_at,w.doctrine,p.username player_name,
      greatest(1,u.claim_power*case w.doctrine when 'defensive' then 1.1 when 'aggressive' then .9 else 1 end/
        (case when p.team_buff_expires_at>now() then 2 else 1 end))*
        case when m.mode='explore' then 1.2 else 1 end step_seconds
    from public.warfare_marches m join public.team_units u on u.id=m.unit_id
    join public.profiles p on p.id=m.owner_id left join public.xern_war_doctrines w on w.owner_id=m.owner_id
    where m.active and (uid is null or m.owner_id=uid) and m.last_step_at<=now()-
      make_interval(secs=>greatest(1,u.claim_power*case w.doctrine when 'defensive' then 1.1 when 'aggressive' then .9 else 1 end/
        (case when p.team_buff_expires_at>now() then 2 else 1 end))*case when m.mode='explore' then 1.2 else 1 end)
    order by m.last_step_at, m.unit_id
  loop
    update public.warfare_marches set last_step_at=case when march.mode='explore'
      then greatest(last_step_at+make_interval(secs=>march.step_seconds),now()-interval '3 seconds') else now() end
      where unit_id=march.unit_id;
    if xern_private.sales_active(march.owner_id) or exists(select 1 from public.warfare_live_battles
      where status='active' and march.owner_id in(attacker_id,defender_id)) then continue; end if;
    previous:=march.current_plot_key;
    for step in 1..least(8,march.unit_count) loop
      if march.mode='recall' then
        -- Redeploy directly to Homebase, preserving the squad and its equipment.
        chosen:=xern_private.home_plot(march.owner_id);
        if chosen is not null then
          update public.team_units set stationed_plot_key=chosen where id=march.unit_id;
          update public.warfare_marches set current_plot_key=chosen,active=false,mode='hold',target_plot_key=null where unit_id=march.unit_id;
        end if;
        exit;
      end if;
      if march.mode='explore' then
        chosen:=xern_private.next_exploration_plot(march.unit_id,march.owner_id,
          coalesce(march.stationed_plot_key,xern_private.home_plot(march.owner_id)));
      else
        if previous=march.target_plot_key then
          update public.warfare_marches set active=false where unit_id=march.unit_id;
          exit;
        end if;
        chosen:=xern_private.rally_front_plot(march.unit_id,march.owner_id,previous,march.target_plot_key,
          coalesce(march.stationed_plot_key,previous));
      end if;
      exit when chosen is null;
      select owner_id into enemy from public.land_claims where country_key=chosen;
      if enemy is not null and enemy<>march.owner_id then
        a:=xern_private.force_stats(march.owner_id,chosen); d:=xern_private.force_stats(enemy,chosen);
        insert into public.warfare_live_battles(plot_key,attacker_id,defender_id,attacker_hp,defender_hp,
          attacker_max_hp,defender_max_hp,attacker_attack,defender_attack)
        values(chosen,march.owner_id,enemy,a[1],d[1],a[1],d[1],a[2],d[2]) on conflict do nothing;
        get diagnostics n=row_count; battles:=battles+n;
        exit;
      elsif enemy is null then
        insert into public.land_claims(country_key,country_name,owner_id,owner_name)
          values(chosen,'Explored territory',march.owner_id,march.player_name) on conflict do nothing;
        get diagnostics n=row_count; claimed:=claimed+n;
      end if;
      previous:=chosen;
      update public.warfare_marches set current_plot_key=previous where unit_id=march.unit_id;
    end loop;
  end loop;
  return jsonb_build_object('ok',true,'claimed',claimed,'battles',battles);
end
$function$;

CREATE OR REPLACE FUNCTION xern_private.battle_tick()
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare battle public.warfare_live_battles; a_hp bigint; d_hp bigint; victor text; n integer:=0;
begin
  for battle in select * from public.warfare_live_battles where status='active' and updated_at<now()-interval '2 seconds'
    order by updated_at,id for update skip locked loop
    if xern_private.allied(battle.attacker_id,battle.defender_id)
      or not exists(select 1 from public.land_claims where country_key=battle.plot_key and owner_id=battle.defender_id) then
      update public.warfare_live_battles set status='cancelled',updated_at=now() where id=battle.id;
      continue;
    end if;
    a_hp:=greatest(0,battle.attacker_hp-battle.defender_attack);
    d_hp:=greatest(0,battle.defender_hp-battle.attacker_attack);
    victor:=case when a_hp=0 then 'defender' when d_hp=0 then 'attacker' end;
    if victor='defender' then
      update public.warfare_marches set active=false,mode='hold',target_plot_key=null where owner_id=battle.attacker_id;
    end if;
    if victor='attacker' then
      perform xern_private.collect_gold(battle.defender_id);
      update public.land_claims set owner_id=battle.attacker_id,
        owner_name=(select username from public.profiles where id=battle.attacker_id),paid=0,created_at=now()
        where country_key=battle.plot_key and owner_id=battle.defender_id;
      perform xern_private.repair_deployments(battle.defender_id);
    end if;
    update public.warfare_live_battles set attacker_hp=a_hp,defender_hp=d_hp,round_no=round_no+1,
      status=case when victor is null then 'active' else 'done' end,winner=victor,updated_at=now() where id=battle.id;
    n:=n+1;
  end loop;
  delete from public.warfare_live_battles where status<>'active' and updated_at<now()-interval '2 days';
  return n;
end
$function$;

CREATE OR REPLACE FUNCTION xern_private.warfare_frontier_tick()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('ok',true,'claimed',0,'battles',0)
$function$;

CREATE OR REPLACE FUNCTION xern_private.process_pending_land_sales()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare uid uuid;
begin
  if not pg_try_advisory_xact_lock(18002) then return; end if;
  for uid in select owner_id from xern_private.land_sales where status='running' order by owner_id limit 10 loop
    perform xern_private.process_sale(uid);
  end loop;

end
$function$;

revoke all on function xern_private.process_pending_land_sales() from public,anon,authenticated;

create or replace function xern_private.world_tick() returns void language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(18002);
  perform xern_private.advance_troops();
end $$;

select cron.schedule('xern-v2-world','*/5 * * * *','select xern_private.world_tick()');

select cron.schedule('xern-v2-sales','30 seconds','select xern_private.process_pending_land_sales()');
