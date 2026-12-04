-- Keep the existing Work Order submission worker and give it an hourly
-- daytime window. Toronto's UTC offset determines which hours dispatch.
do $$
declare
  v_job_id bigint;
begin
  if coalesce(current_setting('cron.timezone', true), '') not in ('GMT', 'UTC', 'Etc/UTC') then
    raise exception 'The Work Order submission schedule requires a UTC cron clock.';
  end if;

  select jobid into strict v_job_id
  from cron.job
  where jobname = 'jgc-auto-submit-work-orders';

  perform cron.alter_job(
    job_id := v_job_id,
    schedule := '0 10-23 * * *',
    command := $command$
      select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'jgc_project_url') || '/functions/v1/auto-submit-work-orders',
        headers := private.jgc_worker_headers(),
        body := jsonb_build_object('source', 'pg_cron', 'scheduled_at', now())
      )
      where extract(hour from now() at time zone 'America/Toronto') between 6 and 18;
    $command$
  );
end;
$$;
