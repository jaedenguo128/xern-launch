import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();
const u='00000000-0000-4000-8000-000000000001',v='00000000-0000-4000-8000-000000000002';
const call=async(name,params=[])=> (await db.query('select public.'+name+'('+params.map((x,i)=>'$'+(i+1)).join(',')+') result',params)).rows[0]?.result;
const exec=s=>db.exec(s);
const player=async id=>exec("reset role; select set_config('request.jwt.claim.sub','"+id+"',false); set role authenticated");
const admin=async()=>exec("reset role");
try{
 await exec(`create role anon; create role authenticated; create role service_role;
 create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 grant usage on schema auth to authenticated,anon,service_role;
 create schema cron;
 create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;`);
 for(const file of (await readdir(new URL('../bootstrap/',import.meta.url))).sort()){
  if(file.startsWith('08'))continue;
  await exec(await readFile(new URL('../bootstrap/'+file,import.meta.url),'utf8'));
  console.log('Applied '+file);
 }
 const nonceA='00000000-0000-4000-8000-0000000000a1',nonceB='00000000-0000-4000-8000-0000000000b1';
 await exec('set role service_role');
 assert(await call('xern_prepare_signup',['Alpha',nonceA]));
 assert(await call('xern_prepare_signup',['Bravo',nonceB]));
 await admin();
 await assert.rejects(db.query(`insert into auth.users values ($1,'alpha@players.example.com','{"username":"Alpha"}','{}')`,[u]),/Invalid Xern registration/);
 await db.query(`insert into auth.users values
   ($1,'alpha@players.example.com',jsonb_build_object('username','Alpha','xern_proof',$3::text),'{}'),
   ($2,'bravo@players.example.com',jsonb_build_object('username','Bravo','xern_proof',$4::text),'{}')`,[u,v,nonceA,nonceB]);
 assert.equal((await db.query('select count(*)::integer n from xern_private.signup_proofs')).rows[0].n,0);
 await exec('set role anon');
 assert.equal(typeof await call('xern_get_home_announcement'),'string');
 await assert.rejects(call('gift_status'),/permission denied/);
 await admin();
 assert.equal(await call('xern_signup_rate_limit',['f'.repeat(64)]),true);
 await player(u);
 assert.equal((await db.query('select * from public.profiles')).rows.length,1);
 await assert.rejects(exec('update public.profiles set money=99999'),/permission denied/);
 await assert.rejects(exec('select * from xern_private.casino_rounds'),/permission denied/);
 await assert.rejects(call('xern_signup_rate_limit',['f'.repeat(64)]),/permission denied/);
 await exec('begin');
 const mission=(a,v='')=>call('quartermaster_action',[a,v]);
 assert.equal((await mission('claim')).stage,0);
 assert.equal((await mission('compass')).stage,0);
 assert.equal((await mission('compass','south')).stage,0);
 assert.equal((await mission('identity','zhang liang')).stage,0);
 assert.equal((await mission('compass',' North ')).identity_pending,true);
 assert.equal((await mission('ridge')).stage,0);
 assert.equal((await mission('identity','wrong')).stage,0);
 assert.equal((await mission('status')).identity_pending,true);
 assert.equal((await mission('identity',' Zhang   Liang ')).stage,1);
 assert.equal((await mission('ridge')).stage,2);
 const signal=await mission('status');assert.equal((await mission('tune','000')).stage,2);
 const coast=await mission('tune',signal.frequency);assert.equal(coast.stage,3);
 assert.equal((await mission('inspect','plot:0:0')).stage,3);
 assert.equal((await mission('inspect',['plot:4794:552','plot:6443:1223','plot:3978:132'][coast.island])).stage,4);
 assert.equal((await mission('unlock','S')).stage,4);assert.equal((await mission('unlock','N')).stage,5);
 const wallet=(await db.query('select money from public.profiles where id=$1',[u])).rows[0].money;
 assert.equal((await mission('claim')).money,Number(wallet)+100000);assert.equal((await mission('claim')).money,null);
 assert.equal((await mission('equip')).equipped,true);assert.equal((await mission('unequip')).equipped,false);
 await player(v);assert.equal((await mission('equip')).stage,0);
 await exec('rollback');await player(u);
 console.log('PASS quartermaster puzzle gates, player isolation, single 100k payout and title toggle');
 assert.equal((await call('gift_status')).next_reward,100);
 assert.equal((await call('claim_daily_gift')).money,350);
 assert.equal((await call('claim_daily_gift')).error,'too_soon');
 assert.equal((await call('airdrop_play',['case'])).ok,false);
 const airdropCrate = await call('airdrop_round',['case','start',{}]);
 assert(airdropCrate.ok && airdropCrate.active);
 assert.equal((await call('airdrop_round',['case','hit',{round_id:v}])).ok,false);
 for(let hit=0;hit<5;hit++){
   await admin();
   await exec("update xern_private.airdrop_rounds set state=state-'last_hit' where game='case'");
   await player(u);
   const result=await call('airdrop_round',['case','hit',{round_id:airdropCrate.round_id}]);
   assert(result.ok);
   if(hit===4){
     assert.equal(result.reward,350);
     const balance=result.money;
     assert.equal((await call('airdrop_round',['case','hit',{round_id:airdropCrate.round_id}])).money,balance);
   }
 }
 assert.equal((await call('airdrop_round',['case','start',{}])).ok,false);
 const spin=await call('airdrop_round',['spin','start',{}]);
 const symbols=spin.symbols;
 const expected=new Set(symbols).size===1?350:new Set(symbols).size===2?100:35;
 assert.equal(spin.reward,expected);
 assert.equal((await call('airdrop_round',['spin','status',{}])).money,spin.money);
 const drop=await call('airdrop_round',['bounce','start',{lane:2}]);
 assert.equal(drop.reward,[10,20,50,20,10][drop.slot]);
 assert.equal(drop.path[0],2);
 assert.equal(drop.path.at(-1),drop.slot);
 assert.equal((await call('airdrop_round',['bounce','start',{lane:99}])).ok,false);
 const deck=await call('airdrop_round',['deck','start',{}]);
 assert.equal(deck.state.board,undefined);
 await admin();
 const board=(await db.query("select state->'board' board from xern_private.airdrop_rounds where game='deck'")).rows[0].board;
 await player(u);
 let memory;
 for(let symbol=0;symbol<3;symbol++){
   for(let card=0;card<6;card++)if(board[card]===symbol){
     memory=await call('airdrop_round',['deck','pick',{round_id:deck.round_id,card}]);
     assert(memory.ok);
   }
 }
 assert.equal(memory.reward,245);
 assert.equal(memory.pairs,3);
 const reaction=await call('airdrop_round',['reaction','start',{}]);
 assert.equal((await call('airdrop_round',['reaction','finish',{round_id:reaction.round_id,milliseconds:1}])).ok,false);
 await admin();
 await exec("update xern_private.airdrop_rounds set started_at=clock_timestamp()-interval '10 seconds' where game='reaction'");
 await player(u);
 assert.equal((await call('airdrop_round',['reaction','finish',{round_id:reaction.round_id,milliseconds:200}])).reward,60);
 const targetRound=await call('airdrop_round',['target','start',{}]);
 for(let hit=0;hit<5;hit++){
   await admin();
   await exec("update xern_private.airdrop_rounds set state=state-'last_hit',started_at=clock_timestamp()-interval '12 seconds' where game='target'");
   await player(u);
   const result=await call('airdrop_round',['target','hit',{round_id:targetRound.round_id}]);
   assert(result.ok);
   if(hit===4)assert.equal(result.reward,30);
 }
 console.log('PASS server airdrop outcomes, matching pairs, bin payouts, skill tiers, cooldowns and replay protection');
 assert.equal((await call('xern_christmas_open',['red'])).opened[0],'red');
 assert.equal((await call('xern_christmas_open',['red'])).ok,false);
 const transfer=[ 'Bravo',10,'99999999-0000-4000-8000-000000000001'];
 const sent=await call('xern_gift_player',transfer);
 assert(sent.ok); assert.equal((await call('xern_gift_player',transfer)).money,sent.money);
 assert((await call('stock_trade',['FERN','buy',2])).ok);
 assert((await call('stock_trade',['FERN','sell',1])).ok);
 assert.equal((await call('stock_trade',['FERN','sell',100])).ok,false);
 assert((await call('stock_claim_dividends')).ok);
 // Offline payout uses the entire portfolio once, rounded after summation.
 await admin(); await exec('begin');
 await db.query("update public.stock_quotes set price=199 where symbol in ('BTC','FERN')");
 await db.query("insert into public.holdings values ($1,'BTC',1,199)",[u]);
 const opening=Number((await db.query('select money from public.profiles where id=$1',[u])).rows[0].money);
 await exec('select xern_private.pay_daily_stock_dividends()');
 await exec('select xern_private.pay_daily_stock_dividends()');
 await player(u);
 const history=await call('stock_claim_dividends');
 assert.equal(history.yesterday,1);
 assert.equal(history.money,opening+1);
 await assert.rejects(db.query('select xern_private.pay_daily_stock_dividends()'),/permission denied/);
 await exec('rollback'); await player(u);
 console.log('PASS offline closing dividend, whole-portfolio rounding, yesterday and duplicate protection');
 const dice=await call('casino_action',['dice','start',10,50]);
 assert(dice.ok&&dice.roll>=1&&dice.roll<=100);
 assert((await call('casino_action',['plinko','start',10,null])).ok);
 const mines=await call('casino_action',['mines','start',10,null]);
 assert(mines.ok&&mines.active&&!('mines' in mines));
 assert.equal((await call('casino_action',['mines','start',10,null])).ok,false);
 const mine=await call('casino_action',['mines','reveal',null,0]);
 assert(mine.ok);
 if(mine.active)assert((await call('casino_action',['mines','cashout',null,null])).ok);
 const bj=await call('casino_action',['blackjack','start',10,null]);
 assert(bj.active&&bj.dealer[0]===-1);
 assert((await call('casino_action',['blackjack','hit',null,null])).ok);
 if((await call('casino_action',['blackjack','status',null,null])).active)assert((await call('casino_action',['blackjack','stand',null,null])).ok);
 await admin();
 await exec("update public.profiles set money=500000,gold=50000");
 const locations=(x,y)=>Array.from({length:20},(_,i)=>'plot:'+(x+i%5)+':'+(y+Math.floor(i/5)));
 const keys=locations(4940,1050), enemy=locations(4945,1050);
 const labels=keys.map(()=>'Test');
 for(const k of [...keys,...enemy])assert((await db.query('select xern_private.safe_plot($1) valid',[k])).rows[0].valid,k);
 await player(u);
 assert.equal((await call('warfare_market_slots')).capacity,0);
 assert.equal((await call('warfare_buy_asset',['tank'])).ok,false);
 assert((await call('land_trade',['buy',keys,labels])).ok);
 assert.equal((await call('colony_hut_list'))[0].plot,keys[0]);
 assert.equal((await call('land_trade',['buy',enemy,labels])).error,'homebase_exists');
 const crate=await call('team_open_crate',['bronze']);assert(crate.ok);
 assert.equal(crate.unit.unit_count,0);
 assert.equal(crate.unit.stationed_plot_key,null);
 const unit=crate.unit.id;
 {
 await exec('begin');
 await player(u);
 const opening=(await db.query('select money,gold from public.profiles where id=$1',[u])).rows[0];
 assert.equal((await call('warfare_market_slots')).capacity,0);
 await admin();
 const fillPlots=async target=>db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) select 'slot-test:'||n,'Slot test',$1,'Alpha' from generate_series((select count(*)::int+1 from public.land_claims where owner_id=$1),$2::int) n",[u,target]);
 await fillPlots(9999);await player(u);
 assert.equal((await call('warfare_buy_asset',['tank'])).ok,false);
 await admin();await fillPlots(10000);await player(u);
 assert.equal((await call('warfare_market_slots')).capacity,1);
 const asset=await call('warfare_buy_asset',['tank']);
 assert(asset.ok&&keys.includes(asset.plot_key));
 assert.equal(asset.money,opening.money-5000);
 assert.equal((await call('warfare_market_slots')).used,1);
 assert.equal((await call('warfare_buy_asset',['tower'])).ok,false);
 await admin();await db.query("update public.warfare_assets set expires_at=now()-interval '1 second' where owner_id=$1",[u]);
 await player(u);assert.equal((await call('warfare_market_slots')).used,0);
 const tower=await call('warfare_buy_asset',['tower']);assert(tower.ok);assert.equal(tower.money,asset.money-4000);

 for(const qty of [0,51,-1])assert.equal((await call('team_buy_units_xergs',[unit,qty])).ok,false);
 const batch=await call('team_buy_units_xergs',[unit,50]);assert(batch.ok);
 assert.equal(batch.money,tower.money-batch.amount);
 const single=await call('team_trade_units',[unit,1,'buy']);assert(single.ok);
 assert.equal(batch.amount,50*single.amount);assert.equal(single.gold,batch.gold-single.amount);
 assert.equal((await call('team_trade_units',[unit,50,'sell'])).ok,true);
 assert.equal((await call('team_trade_units',[unit,2,'sell'])).ok,false);
 await admin();await db.query('update public.team_units set unit_count=499 where id=$1',[unit]);
 await player(u);assert.equal((await call('team_buy_units_xergs',[unit,2])).error,'max_characters');
 assert((await call('team_buy_units_xergs',[unit,1])).ok);
 await admin();await db.query('update public.team_units set unit_count=0 where id=$1',[unit]);
 await db.query('update public.profiles set money=0,gold=0 where id=$1',[u]);
 await db.query('delete from public.warfare_assets where owner_id=$1',[u]);
 await player(u);assert.equal((await call('team_buy_units_xergs',[unit,1])).error,'insufficient_funds');
 assert.equal((await call('team_trade_units',[unit,1,'buy'])).error,'insufficient_gold');
 assert.equal((await call('warfare_buy_asset',['tank'])).ok,false);
 assert.equal((await call('warfare_market_slots')).used,0);
 assert.equal((await db.query('select unit_count from public.team_units where id=$1',[unit])).rows[0].unit_count,0);
 await exec('rollback');
 console.log('PASS 50-million-acre equipment threshold, equipment placement and charge, full slot, troop quantity bounds, bulk totals, oversell and 500 limit');
 }

 await admin();
 assert.equal((await db.query("select count(*)::integer n from public.warfare_marches where unit_id=$1",[unit])).rows[0].n,0);
 await player(u);
 assert((await call('team_buy_units_xergs',[unit,3])).ok);
 assert((await call('team_trade_units',[unit,3,'sell'])).ok);
 await admin();
 assert.equal((await db.query("select unit_count from public.team_units where id=$1",[unit])).rows[0].unit_count,0);
 assert.equal((await db.query("select count(*)::integer n from public.warfare_marches where unit_id=$1",[unit])).rows[0].n,0);
 await player(u);
 assert((await call('team_trade_units',[unit,2,'buy'])).ok);
 assert.equal((await call('colony_hut_stats',[u])).units[0][2],2);
 assert((await call('warfare_command',[unit,'hold'])).ok);
 assert((await call('warfare_set_explore',[unit])).ok);
 assert((await call('warfare_set_march',[unit,keys[1]])).ok);
 assert((await call('warfare_set_colony_rally',[keys[2]])).ok);
 assert((await call('warfare_command',[unit,'recall'])).ok);
 assert((await call('xern_set_war_doctrine',['aggressive'])).ok);
 assert((await call('team_buy_boost')).ok);
 assert((await call('team_warfare_tick',[[],[]])).ok);
 await admin();
 await exec("update public.warfare_marches set last_step_at=now()-interval '1 hour'; select xern_private.world_tick()");
 await player(u);
 assert((await call('warfare_sell_plots',[1])).ok);
 assert((await call('xern_start_sell_all_land')).ok);
 const sale=await call('xern_sell_all_land_status');assert.equal(sale.status,'done');
 assert.equal(sale.remaining,0);
 assert.deepEqual(await call('colony_hut_list'),[]);
 assert((await call('land_trade',['buy',keys,labels])).ok);
 assert((await call('xern_clan_action',['create','The Alpha Clan',false,null,null])).ok);
 assert((await call('xern_clan_action',['invite',null,null,null,'Bravo'])).ok);
 assert((await call('xern_send_owner_message',['Test report'])).ok);
 assert.equal((await call('xern_set_home_announcement',['No access'])).ok,false);
 const clan=(await db.query('select * from public.xern_clan_stats()')).rows[0].id;
 await player(v);
 assert.equal((await db.query('select * from public.xern_clan_invites')).rows.length,1);
 assert((await call('xern_clan_action',['join',null,null,clan,null])).ok);
 assert((await call('land_trade',['buy',enemy,labels])).ok);
 await admin();
 await db.query('insert into xern_private.owner_accounts values($1)',[u]);
 await player(u);
 assert(await call('xern_is_owner'));
 assert((await call('xern_set_home_announcement',['New announcement'])).ok);
 assert.equal(await call('xern_get_home_announcement'),'New announcement');
 assert((await db.query('select * from public.xern_read_owner_messages()')).rows[0].message==='Test report');
 assert((await call('xern_delete_owner_message',[1])).ok);
 assert((await call('xern_clan_weekly_payout')).ok);
 await admin();
 await exec("delete from public.warfare_live_battles; delete from public.warfare_marches; delete from public.land_claims;");
 await exec("create or replace function xern_private.safe_plot(key text) returns boolean language sql immutable as $$select true$$");
 await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values('plot:4000:1400','Circle test',$1,'Alpha')",[u]);
 await db.query("update public.team_units set stationed_plot_key='plot:4000:1400',unit_count=1 where id=$1",[unit]);
 const explored=[];
 for(let i=0;i<48;i++){
   const next=(await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k;
   assert(next,'circle should have a connected next plot');
   explored.push(next);
   await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values($1,'Circle test',$2,'Alpha')",[next,u]);
 }
 const xy=explored.map(k=>k.split(':').slice(1).map(Number));
 const width=Math.max(...xy.map(p=>p[0]))-Math.min(...xy.map(p=>p[0]));
 const height=Math.max(...xy.map(p=>p[1]))-Math.min(...xy.map(p=>p[1]));
 assert(Math.max(width,height)<=2*Math.min(width,height),'outward fronts should stay spread across both axes');
 assert(xy.some(p=>p[0]<4000)&&xy.some(p=>p[0]>4000)&&xy.some(p=>p[1]<1400)&&xy.some(p=>p[1]>1400));
 const distances=xy.map(([x,y])=>(x-4000)**2+(y-1400)**2);
 assert(Math.max(...distances)<64,'fronts should expand around the station rather than form long lines');
 assert(distances.some((d,i)=>i>0&&d<distances[i-1]),'a natural front need not finish perfect rings');
 // A lost inner frontier can be recovered by an existing squad.
 await db.query("delete from public.land_claims where country_key<>'plot:4000:1400'");
 await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400')",[unit,u]);
 assert((await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k);
 await db.query("update public.warfare_marches set active=false");
 await exec("update public.profiles set team_buff_expires_at=null; delete from public.xern_war_doctrines;");
 await db.query("insert into public.warfare_marches(unit_id,owner_id,current_plot_key,mode,active,last_step_at) values($1,$2,'plot:4000:1400','explore',true,now()-make_interval(secs=>(select claim_power*1.1 from public.team_units where id=$1)))",[unit,u]);
 const before=(await db.query("select count(*)::integer n from public.land_claims")).rows[0].n;
 await exec("select xern_private.advance_troops()");
 assert.equal((await db.query("select count(*)::integer n from public.land_claims")).rows[0].n,before,'all troops wait for the slower 1.2x interval');
 await db.query("update public.warfare_marches set last_step_at=now()-interval '1 hour'");
 await exec("select xern_private.advance_troops()");
 assert.equal((await db.query("select count(*)::integer n from public.land_claims")).rows[0].n,before+1);
 console.log('PASS circular connected exploration, balanced directions, territory-loss recovery and slower timing');
 await admin();
 await exec("delete from xern_private.stock_liquidity where symbol='FERN'; update public.profiles set money=1000000000; update public.stock_quotes set price=100,depth=1 where symbol='FERN'");
 await player(u);
 assert((await call('stock_trade',['FERN','buy',100])).ok);
 await admin();
 assert.equal(Number((await db.query("select price from public.stock_quotes where symbol='FERN'")).rows[0].price),200);
 await player(u);
 assert((await call('stock_trade',['FERN','sell',100])).ok);
 await admin();
 assert.equal(Number((await db.query("select price from public.stock_quotes where symbol='FERN'")).rows[0].price),100);
 await exec("delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=10,depth=1 where symbol='FERN'");
 await player(u);
 assert((await call('stock_trade',['FERN','buy',10000])).ok);
 await admin();
 assert.equal(Number((await db.query("select price from public.stock_quotes where symbol='FERN'")).rows[0].price),110);
 console.log('PASS supply-based buy/sell price impact');

 // Changing the quoted price simulates a scheduled external move between test scenarios.
 for(const [initialPrice,quantities] of [[100,[100]],[100,[10,10,10,10,10,10,10,10,10,10]],[1,[1,1,1,1]],[10,[10000]],[99999999,[1]]]){
   await admin();
   await exec("delete from xern_private.stock_position_basis where symbol='FERN'; delete from xern_private.stock_player_impact where symbol='FERN'; delete from xern_private.stock_movements where symbol='FERN'");
   await db.query("update public.holdings set shares=4,cost=4*$1 where owner_id=$2 and symbol='FERN'",[initialPrice,u]);
   await db.query("delete from xern_private.stock_liquidity where symbol='FERN'");
   await db.query("update public.stock_quotes set price=$1,depth=1 where symbol='FERN'",[initialPrice]);
   await db.query("update public.profiles set money=1000000000000 where id=$1",[u]);
   await player(u);
   const start=1000000000000;
   let bought=0;
   for(const amount of quantities){assert((await call('stock_trade',['FERN','buy',amount])).ok);bought+=amount;}
   const sold=await call('stock_trade',['FERN','sell',bought]);
   assert(sold.ok);assert(sold.money<=start,'split buys / bulk sell must not create money');
   // Reverse the pattern while selling existing shares.
   const before=sold.money;
   assert((await call('stock_trade',['FERN','sell',4])).ok);
   for(let n=0;n<4;n++)assert((await call('stock_trade',['FERN','buy',1])).ok);
   await admin();
   const after=Number((await db.query("select money from public.profiles where id=$1",[u])).rows[0].money);
   assert(after<=before,'bulk sell / split buy must not create money');
 }
 await admin();
 await exec("delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=100,depth=1 where symbol='FERN'");
 await exec("delete from public.holdings where owner_id='"+u+"' and symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'");
 await player(u);
 const buyRound=await call('stock_trade',['FERN','buy',100]);
 assert.equal(buyRound.value,10000,'buyers pay the displayed quote');
 assert.equal((await call('stock_trade',['FERN','sell',100] )).value,10000);
 console.log('PASS round-trip exploit, split orders, reverse cycles, price bounds and execution totals');

 await admin();
 await exec("delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=100,depth=1 where symbol='FERN'");
 await db.query("update public.profiles set money=3000000 where id=$1",[u]);
 await player(u);
 const preview=await call('stock_quote',['FERN','buy',30001]);
 assert(preview.ok && !preview.can_trade);
 const max=preview.affordable_shares;
 const maxQuote=await call('stock_quote',['FERN','buy',max]);
 assert(maxQuote.can_trade && maxQuote.value<=3000000);
 assert.equal((await call('stock_quote',['FERN','buy',max+1])).can_trade,false);
 const maxBuy=await call('stock_trade',['FERN','buy',max]);
 assert(maxBuy.ok);
 assert.equal(maxBuy.value,maxQuote.value,'preview must equal execution total');
 const sellPreview=await call('stock_quote',['FERN','sell',max]);
 const sell=await call('stock_trade',['FERN','sell',max]);
 assert.equal(sell.value,sellPreview.value);
 assert(sell.money<=3000000);
 console.log('PASS affordable Buy Max, exact buy/sell quotes and round-trip protection');

 await admin();
 await exec('select xern_private.stock_market_tick()');
 const decimalPrices=(await db.query("select count(*)::integer n from public.stock_quotes where price<>round(price) or price<1")).rows[0].n;
 assert.equal(decimalPrices,0);
 await player(u);
 const wholeBuy=await call('stock_trade',['FERN','buy',100]);
 assert(wholeBuy.ok && Number.isInteger(wholeBuy.price));
 const wholeSell=await call('stock_trade',['FERN','sell',100]);
 assert(wholeSell.ok && Number.isInteger(wholeSell.price));
 console.log('PASS whole-number stock quotes, stronger impact and irregular outward exploration');

 await admin();
 for(const [originX,originY,targetX,targetY] of [[4000,1400,4040,1400],[4000,1400,4000,1440],[4000,1400,4030,1430],[4000,2800,4000,2820]]){
   await exec("delete from public.land_claims; delete from xern_private.rally_fronts;");
   const origin='plot:'+originX+':'+originY,target='plot:'+targetX+':'+targetY;
   await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values($1,'Rally test',$2,'Alpha')",[origin,u]);
   let current=origin;
   for(let n=0;n<90;n++){
     const next=(await db.query("select xern_private.rally_front_plot($1,$2,$3,$4,$5) k",[unit,u,current,target,origin])).rows[0].k;
     assert(next);
     assert((await db.query("select exists(select 1 from xern_private.plot_neighbors($1) k join public.land_claims l on l.country_key=k and owner_id=$2) connected",[next,u])).rows[0].connected);
     await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values($1,'Rally test',$2,'Alpha') on conflict do nothing",[next,u]);
     current=next;
   }
   const bounds=(await db.query("select max(split_part(country_key,':',2)::int)-min(split_part(country_key,':',2)::int) w,max(split_part(country_key,':',3)::int)-min(split_part(country_key,':',3)::int) h from public.land_claims")).rows[0];
   assert(bounds.w>=3&&bounds.h>=2,'rally should claim flanks instead of one straight line');
   const head=(await db.query("select head from xern_private.rally_fronts where unit_id=$1",[unit])).rows[0].head.split(':').slice(1).map(Number);
   assert(Math.abs(head[0]-targetX)+Math.abs(head[1]-targetY)<Math.abs(originX-targetX)+Math.abs(originY-targetY),'rally head should move toward target');
 }
 console.log('PASS horizontal, vertical, diagonal and polar rally fronts with connected flanks');

 await admin();
 await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_player_impact where symbol='FERN'; delete from xern_private.stock_movements where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=100,depth=1 where symbol='FERN'; update public.profiles set money=1000000");
 await player(u);
 const quotedBuy=await call('stock_quote',['FERN','buy',100]);
 assert.equal(quotedBuy.unit_price,100);
 assert.equal(quotedBuy.value,10000);
 assert.equal((await call('stock_trade',['FERN','buy',100,99])).error,'price_changed');
 assert((await call('stock_trade',['FERN','buy',100,100])).ok);
 assert.equal((await call('stock_quote',['FERN','sell',100])).unit_price,100,'own buying cannot inflate the sell quote');
 await player(v);
 assert((await call('stock_trade',['FERN','buy',100])).ok);
 await player(u);
 const otherSale=await call('stock_trade',['FERN','sell',100]);
 assert.equal(otherSale.value,10000,'other accounts cannot inflate redemption above the reference');
 await player(v);
 assert((await call('stock_trade',['FERN','sell',100])).ok);
 await admin();
 const combined=Number((await db.query('select sum(money) total from public.profiles where id in ($1,$2)',[u,v])).rows[0].total);
 assert(combined<=2000000,'two-player round trip cannot mint money');
 console.log('PASS flat displayed buy price, own-trade sell protection, quote changes and cross-player accounting');
 await admin();
 await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=36,depth=1 where symbol='FERN'; update public.profiles set money=1000000");
 await player(u);
 const symmetricBuy=await call('stock_trade',['FERN','buy',1000,36]);
 assert.equal(symmetricBuy.value,36000);
 const buyMove=symmetricBuy.price-36;
 assert(buyMove>0);
 await admin();
 await exec("update public.stock_quotes set price=price+1 where symbol='FERN'");
 await player(u);
 const symmetricSell=await call('stock_trade',['FERN','sell',1000]);
 assert(symmetricSell.ok);
 assert.equal(symmetricBuy.price+1-symmetricSell.price,buyMove,'market tick must not amplify sell movement');
 assert.equal(symmetricSell.price,37,'equal buy/sell must cancel, preserving the external +1 move');
 console.log('PASS symmetric buy/sell movement across market ticks, exact 36/share charge, no extra crash');
 await admin();
 await db.query("update public.profiles set money=1000000,gold=1000000 where id=$1",[u]);
 const deimos=(await db.query("insert into public.team_units(owner_id,unit_name,rarity,unit_type,speed,health,claim_power,attack_value,unit_count,gold_per_hour,duplicate_tokens) select $1,unit_name,rarity,unit_type,speed,health,claim_power,attack_value,0,gold_per_hour,10 from xern_private.unit_catalog where unit_name='Deimos' returning *",[u])).rows[0];
 await player(u);
 const goldBuy=await call('team_trade_units',[deimos.id,1,'buy']);
 assert(goldBuy.ok);assert.equal(goldBuy.amount,30000);assert.equal(goldBuy.money,1000000);assert.equal(goldBuy.gold,970000);
 const xergBuy=await call('team_buy_units_xergs',[deimos.id,1]);
 assert(xergBuy.ok);assert.equal(xergBuy.amount,30000);assert.equal(xergBuy.money,970000);
 const levelled=await call('team_level_unit',[deimos.id]);
 assert(levelled.ok);assert.equal(levelled.unit.level,2);assert.equal(levelled.unit.duplicate_tokens,0);
 for(const [stat,increment] of [['speed',4],['health',30],['attack_value',12],['gold_per_hour',12]])assert.equal(levelled.unit[stat],deimos[stat]+increment);
 assert.equal(levelled.unit.claim_power,deimos.claim_power);
 console.log('PASS Deimos costs 30000 in either currency; levelling consumes cards and increases character stats');
 await admin();
 const legendary=(await db.query("insert into public.team_units(owner_id,unit_name,rarity,unit_type,speed,health,claim_power,attack_value,unit_count,gold_per_hour,duplicate_tokens) select $1,unit_name,rarity,unit_type,speed,health,claim_power,attack_value,0,gold_per_hour,10 from xern_private.unit_catalog where rarity='legendary' limit 1 returning *",[u])).rows[0];
 await player(u);
 const legendLevel=await call('team_level_unit',[legendary.id]);assert(legendLevel.ok);
 for(const [stat,bonus] of [['speed',3],['health',20],['attack_value',8],['gold_per_hour',8]])assert.equal(legendLevel.unit[stat],legendary[stat]+bonus);
 console.log('PASS larger legendary and Deimos level bonuses');
 await admin();
 await db.query("update public.team_units u set speed=c.speed+2,health=c.health+10,attack_value=c.attack_value+5,gold_per_hour=c.gold_per_hour+5 from xern_private.unit_catalog c where c.unit_name=u.unit_name and u.id in ($1,$2)",[deimos.id,legendary.id]);
 const bonusMigration=await readFile(new URL('../bootstrap/21_rare_unit_level_bonuses.sql',import.meta.url),'utf8');
 await exec(bonusMigration.slice(bonusMigration.indexOf('-- Settle existing income')));
 const retro=(await db.query('select id,speed,health,attack_value,gold_per_hour from public.team_units where id in ($1,$2)',[deimos.id,legendary.id])).rows;
 for(const row of retro){const expected=row.id===deimos.id?levelled.unit:legendLevel.unit;for(const stat of ['speed','health','attack_value','gold_per_hour'])assert.equal(row[stat],expected[stat]);}
 console.log('PASS existing earned levels receive the additional bonuses');
 await admin();await exec('select setseed(.42)');
 await exec("update public.stock_quotes set price=case symbol when 'FERN' then 1 when 'BTC' then 100000000 when 'XERG' then 13 else 1000 end");
 let upMoves=0,downMoves=0,stillMoves=0;
 for(let tick=0;tick<20;tick++){
   const previous=(await db.query("select q.symbol,q.price,coalesce(m.total,0) total from public.stock_quotes q left join xern_private.stock_movements m using(symbol)")).rows;
   await exec('select xern_private.stock_market_tick()');
   const current=(await db.query("select q.symbol,q.price,m.total from public.stock_quotes q join xern_private.stock_movements m using(symbol)")).rows;
   for(const before of previous){const after=current.find(r=>r.symbol===before.symbol),delta=Number(after.price)-Number(before.price);
     assert(Number.isInteger(Number(after.price))&&Number(after.price)>=1&&Number(after.price)<=100000000);
     assert(Math.abs(delta)<=1);
     assert.equal(Number(after.total)-Number(before.total),delta,'random server moves must be tracked separately from player impact');
     if(delta>0)upMoves++;else if(delta<0)downMoves++;else stillMoves++;
   }
 }
 assert(upMoves>0&&downMoves>0&&stillMoves>0);
 console.log('PASS independent small random stock moves, integer bounds, idle ticks and external-movement accounting');
 await admin();await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; delete from xern_private.stock_player_impact where symbol='FERN'; delete from xern_private.stock_movements where symbol='FERN'; update public.stock_quotes set price=100,depth=1 where symbol='FERN'; update public.profiles set money=2000000");
 await player(u);assert((await call('stock_trade',['FERN','buy',1])).ok);
 await player(v);assert((await call('stock_trade',['FERN','buy',10000])).ok);
 await player(u);assert((await call('stock_trade',['FERN','sell',1])).ok);
 await player(v);assert((await call('stock_trade',['FERN','sell',10000])).ok);
 await admin();const pooled=Number((await db.query('select sum(money) total from public.profiles where id in ($1,$2)',[u,v])).rows[0].total);
 console.log('PASS tiny-order pump round trip cannot create pooled profit');
 assert(pooled<=4000000,'small rounded trades must not create pooled profit');
 for(const initial of [1,13,36,100,99999999])for(const [small,large]of [[1,10000],[2,1000],[7,30000],[100,1],[1000,10000]]){
   await admin();await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; delete from xern_private.stock_player_impact where symbol='FERN'; delete from xern_private.stock_movements where symbol='FERN'; update public.profiles set money=1000000000000000");await db.query("update public.stock_quotes set price=$1,depth=1 where symbol='FERN'",[initial]);
   await player(u);assert((await call('stock_trade',['FERN','buy',small])).ok);
   await player(v);assert((await call('stock_trade',['FERN','buy',large])).ok);
   await player(u);assert((await call('stock_trade',['FERN','sell',small])).ok);
   await player(v);assert((await call('stock_trade',['FERN','sell',large])).ok);
   await admin();const state=(await db.query("select (select sum(money) from public.profiles where id in ($1,$2)) money,(select price from public.stock_quotes where symbol='FERN') price",[u,v])).rows[0];
   assert(Number(state.money)<=2000000000000000,'pooled arbitrage '+JSON.stringify({initial,small,large,money:state.money}));assert.equal(Number(state.price),initial,'net-zero shares must restore price');
 }
 console.log('PASS 25 uneven multi-account round trips including min/max prices');
 let auditSeed=48271;const randomInt=max=>{auditSeed=(auditSeed*48271)%2147483647;return auditSeed%max;};
 for(const initial of [1,13,36,100,99999999]){
   await admin();await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; delete from xern_private.stock_player_impact where symbol='FERN'; delete from xern_private.stock_movements where symbol='FERN'; update public.profiles set money=1000000000000000");await db.query("update public.stock_quotes set price=$1,depth=1 where symbol='FERN'",[initial]);
   const owned=[0,0];let rawQuote=initial;
   for(let order=0;order<50;order++){const actor=randomInt(2),sell=owned[actor]>0&&randomInt(2)===0,n=sell?1+randomInt(owned[actor]):1+randomInt(500);await player([u,v][actor]);const t=await call('stock_trade',['FERN',sell?'sell':'buy',n]);assert(t.ok);rawQuote+=(sell?-1:1)*Math.min(n,100);assert.equal(t.price,Math.max(1,Math.min(100000000,rawQuote)));owned[actor]+=sell?-n:n;}
   for(let actor=0;actor<2;actor++){if(owned[actor]){rawQuote-=Math.min(owned[actor],100);await player([u,v][actor]);assert((await call('stock_trade',['FERN','sell',owned[actor]])).ok);}}
   await admin();const ending=(await db.query("select (select sum(money) from public.profiles where id in ($1,$2)) money,(select price from public.stock_quotes where symbol='FERN') price",[u,v])).rows[0];
   assert(Number(ending.money)<=2000000000000000,'mixed-order arbitrage '+JSON.stringify({initial,money:ending.money}));assert.equal(Number(ending.price),Math.max(1,Math.min(100000000,rawQuote)));
 }
 await player(u);const guardQuote=await call('stock_quote',['FERN','buy',1]);
 assert.equal((await call('stock_trade',['FERN','buy',1,guardQuote.unit_price,guardQuote.value+1])).error,'price_changed');
 console.log('PASS 250 mixed two-player orders, full liquidations, and exact-total race protection');
 await admin();
 // A legacy seller can have a negative adjusted basis. Even a complete
 // liquidation has a positive integer bid and bounded demand movement.
 await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=100,depth=10000 where symbol='FERN'");
 await db.query("insert into public.holdings values ($1,'FERN',1500000,150000000)",[u]);
 await db.query("insert into xern_private.stock_position_basis values ($1,'FERN',-1000000000000000,0) on conflict(owner_id,symbol) do update set basis_value=excluded.basis_value, other_index=0",[u]);
 await player(u);
 const liquidation=await call('stock_quote',['FERN','sell',1500000]);
 assert.equal(liquidation.unit_price,1);
 assert.equal(liquidation.value,1500000);
 assert.equal(liquidation.price,1);
 assert((await call('stock_trade',['FERN','sell',1500000,1,1500000])).ok);
 for(let cycle=0;cycle<5;cycle++){
   const purchase=await call('stock_trade',['FERN','buy',1500000]);
   assert(purchase.ok);
   for(const n of [1,99999,1400000]){
     const sale=await call('stock_trade',['FERN','sell',n]);
     assert(sale.ok && sale.value>=n);
   }
   await admin();
   const end=Number((await db.query('select money from public.profiles where id=$1',[u])).rows[0].money);
   assert(end<=purchase.money+purchase.value,'split sales must not create cash');
   await player(u);
 }
 await admin();
 console.log('PASS legacy negative basis, positive large sales, minimum price and repeated bulk cycles');
 await exec("delete from public.holdings where symbol='FERN'; delete from xern_private.stock_liquidity where symbol='FERN'; update public.stock_quotes set price=3000 where symbol='FERN'; update public.profiles set money=1000000000000");
 await player(u);
 for (const [side,n,price] of [['buy',10,3010],['sell',10,3000],['buy',1,3001],['buy',999,3101],['buy',1000000,3201],['sell',1001000,3101]]) {
   const preview=await call('stock_quote',['FERN',side,n]);
   assert(preview.can_trade && preview.value>=n);
   if(n===10) assert.equal(preview.value,30000);
   const trade=await call('stock_trade',['FERN',side,n,preview.unit_price,preview.value]);
   assert(trade.ok);
   assert.equal(trade.price,price);
 }
 await admin();
 await exec('begin');
 await exec("delete from public.holdings;delete from xern_private.stock_liquidity;delete from xern_private.stock_position_basis;delete from public.stock_dividend_payouts;update public.stock_quotes set price=2 where symbol='FERN';update public.profiles set money=1000000");
 await player(u);
 const cheapBuy=await call('stock_trade',['FERN','buy',1000]);assert.equal(cheapBuy.value,2000);assert.equal(cheapBuy.price,102);
 assert.equal((await call('stock_claim_dividends')).dividend_basis,2000);
 await player(v);assert.equal((await call('stock_trade',['FERN','buy',1])).price,103);
 await player(u);assert.equal((await call('stock_claim_dividends')).dividend_basis,3000);
 await admin();await exec('select xern_private.pay_daily_stock_dividends()');await player(u);
 assert.equal((await call('stock_claim_dividends')).yesterday,15);
 assert.equal((await call('stock_trade',['FERN','sell',500])).price,3);
 assert.equal((await call('stock_claim_dividends')).dividend_basis,1500);
 await admin();await exec('rollback');
 console.log('PASS one Xerg per share, split orders, 100-Xerg per-order cap and exact example');
 const oldExpansion=await readFile(new URL('../bootstrap/16_whole_stock_prices_and_outward_frontiers.sql',import.meta.url),'utf8');
 const referenceStart=oldExpansion.indexOf('create or replace function xern_private.next_exploration_plot(');
 await exec(oldExpansion.slice(referenceStart,oldExpansion.indexOf('$$;',referenceStart)+3).replace('next_exploration_plot(','next_exploration_plot_reference('));
 await exec("delete from public.land_claims; update xern_private.terrain set pixels=decode(repeat('ff',375),'hex')");
 const radius=process.env.XERN_BENCHMARK==='1'?300:24;
 await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) select 'plot:'||(4000+dx)||':'||(1400+dy),'Benchmark',$1,'Alpha' from generate_series(-$2::integer,$2::integer) dx cross join generate_series(-$2::integer,$2::integer) dy where dx*dx+dy*dy<=$2::integer*$2::integer",[u,radius]);
 await db.query("insert into xern_private.exploration_rings(unit_id,anchor,radius) values($1,'plot:4000:1400',$2) on conflict(unit_id) do update set anchor=excluded.anchor,radius=excluded.radius",[unit,radius]);
 await exec('analyze public.land_claims');
 let oldMs=0,newMs=0,referencePlot,cachedPlot;
 for(let run=0;run<3;run++){
   const before=performance.now();referencePlot=(await db.query("select xern_private.next_exploration_plot_reference($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k;oldMs+=performance.now()-before;
   const after=performance.now();cachedPlot=(await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k;newMs+=performance.now()-after;
   assert(cachedPlot);assert.equal((await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k,cachedPlot,'unchanged state keeps cached candidate order stable');
 }
 console.log('Expansion benchmark radius',radius,'reference ms',oldMs.toFixed(1),'cached ms',newMs.toFixed(1),'speedup',(oldMs/newMs).toFixed(1));

 await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values($1,'Changed ownership',$2,'Alpha')",[cachedPlot,u]);
 const expectedNext=(await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k;
 assert.notEqual(expectedNext,cachedPlot,'new claims cannot be selected again');
 await db.query('delete from xern_private.exploration_candidate_sets where unit_id=$1',[unit]);
 assert.equal((await db.query("select xern_private.next_exploration_plot($1,$2,'plot:4000:1400') k",[unit,u])).rows[0].k,expectedNext,'rebuilding geometry preserves the same outward order');
 await player(u);
 let mapCursor=null,mapKeys=new Set(),mapPages=0;
 do{const page=await call('warfare_map_page',[mapCursor,1000]);assert(page.ok);mapPages++;for(const plot of page.plots){assert(page.owners[plot[1]]);assert(!mapKeys.has(plot[0]));mapKeys.add(plot[0]);}mapCursor=page.next;}while(mapCursor);
 await admin();assert.equal(mapKeys.size,Number((await db.query('select count(*) n from public.land_claims')).rows[0].n));
 await player(u);const largePage=await call('warfare_map_page',[null,10000]);assert(largePage.plots.length>1000,'compact aggregation bypasses the REST row cap');
 assert.equal((await call('warfare_map_page',['invalid',10000])).ok,false);
 assert.equal((await call('warfare_map_page',[null,10001])).ok,false);
 assert.deepEqual((await call('warfare_map_delta',[largePage.revision])).plots,[]);
 await admin();
 await db.query("insert into public.land_claims(country_key,country_name,owner_id,owner_name) values('plot:1:1','Delta fixture',$1,'Bravo')",[v]);
 await player(u);
 const incremental=await call('warfare_map_delta',[largePage.revision]);
 assert.equal(incremental.plots.length,1);
 assert.deepEqual(incremental.plots[0].slice(0,3),['plot:1:1',v,'Bravo']);
 await admin(); await exec("delete from public.land_claims where country_key='plot:1:1'");
 await player(u);assert.equal((await call('warfare_map_delta',[incremental.revision])).reset,true);
 assert.equal((await call('warfare_map_delta',[-1])).reset,true);
 console.log('PASS idle map refresh, incremental ownership and recovery after deletion');
 console.log('PASS compact map pagination, owner dictionaries, metadata and input bounds');
 await player(u);await assert.rejects(db.query('select * from xern_private.exploration_candidates'),/permission denied/);
 console.log('PASS loose outward cached expansion, live ownership checks and private cache access');
 console.log('PASS fresh signup trigger, grants, daily rewards, airdrops, gifts, stocks, all casino games, land, troop commands, clan actions and owner messaging');
}finally{await db.close();}
