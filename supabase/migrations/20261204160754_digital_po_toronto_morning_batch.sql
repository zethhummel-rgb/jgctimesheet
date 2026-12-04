-- The project cron clock uses UTC. Only the candidate that lands at 08:00
-- America/Toronto can dispatch the batch, including after DST transitions.
create function private.dispatch_digital_po_morning_batch(p_run_at timestamptz default now())
returns bigint
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_due_count bigint;
  v_worker_count bigint;
  v_worker_url text;
  v_headers jsonb;
begin
  if extract(hour from p_run_at at time zone 'America/Toronto') <> 8 then
    return 0;
  end if;

  select count(*) into v_due_count
  from public.digital_po_email_outbox o
  where o.delivery_status in ('pending', 'failed', 'processing', 'cleanup_pending', 'cleanup_failed')
    and jgc_private.digital_po_email_job_is_due(o.delivery_status, o.next_attempt_at, o.locked_until, p_run_at);

  if v_due_count = 0 then
    return 0;
  end if;

  -- Each Edge Function invocation takes up to five jobs. Queue a batch for every
  -- group of five, using the existing row locks to keep the groups disjoint.
  v_worker_count := (v_due_count + 4) / 5;
  select decrypted_secret || '/functions/v1/send-digital-po-email'
    into strict v_worker_url
    from vault.decrypted_secrets
    where name = 'jgc_project_url';
  v_headers := private.jgc_worker_headers();

  perform net.http_post(
    url := v_worker_url,
    headers := v_headers,
    body := jsonb_build_object('action', 'worker', 'source', 'pg_cron', 'scheduled_at', p_run_at),
    timeout_milliseconds := 120000
  )
  from generate_series(1, v_worker_count);

  return v_worker_count;
end;
$$;

revoke all on function private.dispatch_digital_po_morning_batch(timestamptz) from public, anon, authenticated;

do $$
declare
  v_job_id bigint;
begin
  if current_setting('cron.timezone') not in ('GMT', 'UTC', 'Etc/UTC') then
    raise exception 'The Digital PO morning schedule requires a UTC cron clock.';
  end if;

  select jobid into strict v_job_id from cron.job where jobname = 'jgc-digital-po-email-worker';

  perform cron.alter_job(
    job_id := v_job_id,
    schedule := '0 12,13 * * *',
    command := 'select private.dispatch_digital_po_morning_batch();',
    active := true
  );
end;
$$;
