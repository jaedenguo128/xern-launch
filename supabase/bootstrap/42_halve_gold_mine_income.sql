-- Settle accrued mine income at the previous rate before switching rates.
DO $$
DECLARE miner uuid;
BEGIN
  FOR miner IN SELECT DISTINCT owner_id FROM public.warfare_assets WHERE kind='mine' ORDER BY owner_id LOOP
    PERFORM xern_private.collect_gold(miner);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION xern_private.collect_gold(uid uuid)
 RETURNS public.profiles
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare player public.profiles; rate bigint; earned numeric; mine_earned numeric; elapsed numeric;
begin
  select * into player from public.profiles where id=uid for update;
  select coalesce(sum(u.gold_per_hour*u.unit_count),0) into rate
  from public.team_units u join public.land_claims l on l.country_key=u.stationed_plot_key and l.owner_id=uid
  where u.owner_id=uid;
  elapsed:=greatest(0,extract(epoch from now()-player.income_at));
  earned:=player.income_remainder+rate*elapsed/3600;
  select player.mine_remainder+count(*)*25*elapsed/60 into mine_earned from public.warfare_assets where owner_id=uid and kind='mine';
  update public.profiles set gold=gold+floor(earned)::bigint,money=money+floor(mine_earned)::bigint,
    income_at=now(),income_remainder=earned-floor(earned),mine_remainder=mine_earned-floor(mine_earned)
    where id=uid returning * into player;
  return player;
end
$function$;
