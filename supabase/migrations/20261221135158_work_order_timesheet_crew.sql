-- Work order picker only. Return directory IDs, never shifts, payroll, notes or hours.
create function private.work_order_timesheet_crew(p_job_id uuid, p_work_date date)
returns table(worker_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_number text;
  v_name text;
  v_sunday date := p_work_date - extract(dow from p_work_date)::int;
begin
  if auth.uid() is null or not coalesce(private.jgc_has_full_portal_access(), false)
     or not exists (
       select 1 from public.profiles actor
       where actor.id = auth.uid() and actor.account_status = 'approved'
         and (actor.role in ('admin','supervisor') or exists (
           select 1 from public.work_order_labour_workers w
           join public.employee_feature_access a on a.worker_id = w.id
           where w.profile_id = actor.id and w.approved and a.feature_key = 'work_orders' and a.enabled
         ))
     ) then
    raise exception 'Work order access required.' using errcode = '42501';
  end if;

  select nullif(lower(trim(j.job_number)), ''), nullif(lower(trim(j.job_name)), '')
    into v_number, v_name
  from public.jobs j where j.id = p_job_id and (j.active or public.is_admin());
  if v_number is null or p_work_date is null then return; end if;

  -- A manual entry without a job number is only useful for an unambiguous name.
  if exists (select 1 from public.jobs j where j.id <> p_job_id and lower(trim(j.job_name)) = v_name) then
    v_name := null;
  end if;

  return query
  with entries as (
    select t.profile_id, t.job_number, t.job_name
    from public.timesheet_entries t
    where t.week_start in (v_sunday, p_work_date)
      and private.tm_wo_work_date(t.week_start::text, t.day_of_week) = p_work_date
      and lower(trim(coalesce(nullif(t.entry_type,''),'work'))) = 'work' and t.hours > 0
    union all
    select s.profile_id, coalesce(e->>'jobNumber', e->>'job_number'), coalesce(e->>'jobName', e->>'job_name')
    from public.previous_timesheet_weeks s
    cross join lateral jsonb_array_elements(s.entries) x(e)
    where coalesce(e->>'weekStartValue',e->>'week_start',e->>'weekStart') in (v_sunday::text,p_work_date::text)
      and private.tm_wo_work_date(coalesce(e->>'weekStartValue',e->>'week_start',e->>'weekStart'),
                                  coalesce(e->>'day',e->>'day_of_week',e->>'dayOfWeek')) = p_work_date
      and lower(trim(coalesce(nullif(e->>'entryType',''),e->>'entry_type','work'))) = 'work'
      and case when e->>'hours' ~ '^[0-9]{1,3}([.][0-9]+)?$' then (e->>'hours')::numeric > 0 else false end
  )
  select w.id
  from public.work_order_labour_workers w
  join public.profiles p on p.id = w.profile_id and p.account_status = 'approved'
  join public.employee_feature_access a on a.worker_id = w.id and a.feature_key = 'work_orders' and a.enabled
  where w.approved and exists (
    select 1 from entries t
    where t.profile_id = w.profile_id
      and (lower(trim(t.job_number)) = v_number
        or (nullif(trim(t.job_number),'') is null and lower(trim(t.job_name)) = v_name))
  );
end
$$;

create function public.work_order_timesheet_crew(p_job_id uuid, p_work_date date)
returns table(worker_id uuid)
language sql stable security invoker set search_path = ''
as $$ select * from private.work_order_timesheet_crew(p_job_id, p_work_date) $$;

revoke all on function private.work_order_timesheet_crew(uuid,date),
  public.work_order_timesheet_crew(uuid,date) from public, anon, authenticated;
grant execute on function private.work_order_timesheet_crew(uuid,date),
  public.work_order_timesheet_crew(uuid,date) to authenticated;
