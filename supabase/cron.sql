-- Schedules the publisher to wake up every minute.
-- Run this AFTER deploying the run-scheduler edge function.
--
-- Replace the two placeholders below:
--   <PROJECT-REF>       Supabase project ref (Settings → General)
--   <SCHEDULER-SECRET>  the same value you set as the SCHEDULER_SECRET
--                       edge function secret

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Safe to re-run: drop the old job before creating it again.
select cron.unschedule('run-scheduler')
where exists (select 1 from cron.job where jobname = 'run-scheduler');

select cron.schedule(
  'run-scheduler',
  '* * * * *',
  $$
  select net.http_post(
    url     := 'https://<PROJECT-REF>.supabase.co/functions/v1/run-scheduler',
    headers := jsonb_build_object(
      'Content-Type',       'application/json',
      'x-scheduler-secret', '<SCHEDULER-SECRET>'
    ),
    body    := '{}'::jsonb
  );
  $$
);

-- Check it is registered:
--   select jobname, schedule, active from cron.job;
-- Check recent runs:
--   select * from cron.job_run_details order by start_time desc limit 10;
