-- The three-second world tick generates 28,800 success records per day.
-- Keep six hours for recent timings and retain the existing two-day error history.
select cron.schedule('xern-v2-cron-cleanup','15 * * * *',$job$
  delete from cron.job_run_details d
  where end_time < now()-interval '2 days'
     or (status='succeeded' and end_time < now()-interval '6 hours'
         and jobid=(select jobid from cron.job where jobname='xern-v2-world'))
$job$);
