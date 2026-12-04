-- Reconcile staff alerts after the Work Order editor saves its labour rows.
-- Existing Timesheet saves and the scheduled submission worker still match labour independently.
create function public.refresh_work_order_hours_requests(p_work_order_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor public.profiles%rowtype;
  v_wo public.work_orders%rowtype;
  v_setting public.notification_settings%rowtype;
  v_inserted integer;
begin
  select * into v_actor from public.profiles p
  where p.id = auth.uid() and p.account_status = 'approved';
  if not found or not private.jgc_has_full_portal_access() then
    raise exception 'Approved account required.' using errcode = '42501';
  end if;

  select * into v_wo from public.work_orders w
  where w.id = p_work_order_id
    and (w.created_by = v_actor.id or v_actor.role = 'admin')
  for update;
  if not found then
    raise exception 'Only the Work Order creator or an admin can update these hours requests.' using errcode = '42501';
  end if;

  select * into v_setting from public.notification_settings
  where notification_type = 'wo_hours_requested';

  with staff as materialized (
    select distinct p.id, p.worker_key, p.role
    from public.work_order_labour l
    left join public.work_order_labour_workers d on d.id = l.employee_id and d.approved
    join public.profiles p on p.id = coalesce(d.profile_id, l.employee_id)
    where l.work_order_id = p_work_order_id
      and l.expected is true and l.complete is not true and p.account_status = 'approved'
      and coalesce(l.worker_key, '') not like 'manual-%'
      and lower(coalesce(l.notes, '')) <> 'manual labour entry'
      and coalesce(v_wo.status, 'draft') in ('draft', 'ready_for_submission')
      and v_wo.locked is not true
      and case p.role when 'admin' then coalesce(v_setting.admin_enabled, true)
        when 'supervisor' then coalesce(v_setting.supervisor_enabled, true)
        else coalesce(v_setting.employee_enabled, true) end
  ), existing as materialized (
    select n.id, s.id as staff_id,
      coalesce(n.metadata->>'work_order_date', v_wo.work_order_date::text)
        is not distinct from v_wo.work_order_date::text
      and coalesce(n.metadata->>'job_number', v_wo.job_number, '') = coalesce(v_wo.job_number, '')
      and coalesce(n.metadata->>'job_name', v_wo.job_name, '') = coalesce(v_wo.job_name, '')
      as matches_current_work
    from public.notifications n
    left join staff s on s.id = n.target_profile_id
      or (n.target_profile_id is null and nullif(n.target_worker_key, '') is not null and n.target_worker_key = s.worker_key)
    where n.notification_type = 'wo_hours_requested' and n.source_table = 'work_orders'
      and n.source_id = p_work_order_id::text and n.cleared_at is null
      and (n.expires_at is null or n.expires_at > now())
  ), resolved as (
    update public.notifications n
    set cleared_at = now(), updated_at = now()
    where exists (
      select 1 from existing e
      where e.id = n.id and (e.staff_id is null or not e.matches_current_work)
    )
  )
  insert into public.notifications (
    notification_type, title, message, link_url, target_profile_id, target_worker_key,
    target_worker_email, target_role, source_table, source_id, dedupe_key, metadata, created_by, created_by_name
  )
  select 'wo_hours_requested', 'WO hours requested',
    left(concat_ws(' · ',v_wo.wo_number,v_wo.job_number,v_wo.job_name,v_wo.work_order_date::text),400),
    'timesheet.html',s.id,coalesce(s.worker_key,''),'',coalesce(s.role,'worker'),
    'work_orders',p_work_order_id::text,
    concat('wo-hours-event:',p_work_order_id,':',s.id,':',coalesce(v_wo.updated_at,v_wo.created_at)),
    jsonb_build_object('wo_number',v_wo.wo_number,'job_number',v_wo.job_number,
      'job_name',v_wo.job_name,'work_order_date',v_wo.work_order_date),
    v_actor.id,coalesce(v_actor.display_name,v_actor.worker_key)
  from staff s
  where not exists (
    select 1 from existing e where e.staff_id = s.id and e.matches_current_work
  )
  on conflict (dedupe_key) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;
revoke all on function public.refresh_work_order_hours_requests(uuid) from public, anon;
grant execute on function public.refresh_work_order_hours_requests(uuid) to authenticated;
