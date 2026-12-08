create or replace function xern_private.collect_gold(uid uuid) returns public.profiles
language plpgsql set search_path='' as $$
declare
  player public.profiles;
  rate bigint;
  earned numeric;
  elapsed numeric;
  mines bigint;
  pending numeric;
  payout bigint := 0;
  hour_start timestamptz := date_trunc('hour',now(),'UTC');
begin
  select * into player from public.profiles where id=uid for update;
  select coalesce(sum(u.gold_per_hour*u.unit_count),0) into rate
    from public.team_units u join public.land_claims l on l.country_key=u.stationed_plot_key and l.owner_id=uid
    where u.owner_id=uid;
  elapsed:=greatest(0,extract(epoch from now()-player.income_at));
  earned:=player.income_remainder+rate*elapsed/3600;
  select count(*) into mines from public.warfare_assets where owner_id=uid and kind='mine';
  pending:=player.mine_remainder+mines*25*elapsed/60;
  if player.income_at<hour_start then
    payout:=floor(player.mine_remainder+mines*25*extract(epoch from hour_start-player.income_at)/60);
  end if;
  update public.profiles set gold=gold+floor(earned)::bigint,money=money+payout,
    income_at=now(),income_remainder=earned-floor(earned),mine_remainder=pending-payout
    where id=uid returning * into player;
  return player;
end $$;

create or replace function xern_private.collect_mines() returns void
language plpgsql set search_path='' as $$
declare uid uuid;
begin
  perform pg_advisory_xact_lock(18002);
  for uid in select owner_id from public.warfare_assets where kind='mine'
             union select id from public.profiles where mine_remainder>=1 order by 1 loop
    perform xern_private.collect_gold(uid);
  end loop;
end $$;

select cron.schedule('xern-v2-mines','0 * * * *','select xern_private.collect_mines()');
select cron.schedule('xern-v2-expire-equipment','* * * * *',
  'delete from public.warfare_assets where expires_at<=now() and pg_try_advisory_xact_lock(18002)');
