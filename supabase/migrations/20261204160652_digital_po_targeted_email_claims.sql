-- Make an approved admin's immediate email action claim only the selected PO.
-- Keep the original one-argument RPC available during the Edge Function rollout.
create function jgc_private.digital_po_email_job_is_due(
  p_status text, p_next_attempt_at timestamptz, p_locked_until timestamptz, p_at timestamptz
)
returns boolean
language sql
immutable
set search_path = pg_catalog
as $$
  select (p_status in ('pending', 'failed') and p_next_attempt_at <= p_at)
    or (p_status = 'processing' and coalesce(p_locked_until, '-infinity'::timestamptz) <= p_at)
    or (p_status in ('cleanup_pending', 'cleanup_failed')
      and p_next_attempt_at <= p_at and coalesce(p_locked_until, '-infinity'::timestamptz) <= p_at);
$$;

revoke all on function jgc_private.digital_po_email_job_is_due(text, timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function jgc_private.digital_po_email_job_is_due(text, timestamptz, timestamptz, timestamptz)
  to service_role;

create function public.digital_po_claim_email_jobs(p_limit integer, p_po_id uuid)
returns table (outbox_id uuid, po_id uuid, action text, lock_token uuid)
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  return query
  with candidates as (
    select o.id, o.po_id, o.delivery_status
    from public.digital_po_email_outbox o
    where o.delivery_status in ('pending', 'failed', 'processing', 'cleanup_pending', 'cleanup_failed')
      and jgc_private.digital_po_email_job_is_due(o.delivery_status, o.next_attempt_at, o.locked_until, now())
      and (p_po_id is null or (
        o.po_id = p_po_id and o.submission_sequence = (
          select po.submission_sequence from public.digital_purchase_orders po where po.id = p_po_id
        )
      ))
    order by o.next_attempt_at, o.created_at
    for update of o skip locked
    limit greatest(1, least(coalesce(p_limit, 5), 20))
  ), claimed as (
    update public.digital_po_email_outbox o
    set delivery_status = case
          when c.delivery_status in ('cleanup_pending', 'cleanup_failed') then 'cleanup_pending'
          else 'processing'
        end,
        attempts = case
          when c.delivery_status in ('cleanup_pending', 'cleanup_failed') then o.attempts
          else o.attempts + 1
        end,
        lock_token = gen_random_uuid(),
        locked_until = now() + interval '10 minutes',
        last_error = case
          when c.delivery_status in ('cleanup_pending', 'cleanup_failed') then o.last_error
          else null
        end
    from candidates c
    where o.id = c.id
      and o.delivery_status = c.delivery_status
    returning o.id, o.po_id, o.lock_token, c.delivery_status
  ), marked_sending as (
    update public.digital_purchase_orders po
    set email_status = 'sending'
    from claimed c
    where po.id = c.po_id
      and c.delivery_status not in ('cleanup_pending', 'cleanup_failed')
    returning po.id
  )
  select c.id, c.po_id,
    case when c.delivery_status in ('cleanup_pending', 'cleanup_failed') then 'cleanup' else 'send' end,
    c.lock_token
  from claimed c;
end;
$$;

revoke all on function public.digital_po_claim_email_jobs(integer, uuid) from public, anon, authenticated;
grant execute on function public.digital_po_claim_email_jobs(integer, uuid) to service_role;

create or replace function public.digital_po_claim_email_jobs(p_limit integer default 5)
returns table (outbox_id uuid, po_id uuid, action text, lock_token uuid)
language sql
security invoker
set search_path = pg_catalog, public
as $$
  select j.outbox_id, j.po_id, j.action, j.lock_token
  from public.digital_po_claim_email_jobs(p_limit, null::uuid) j;
$$;
