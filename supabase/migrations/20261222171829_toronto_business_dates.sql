-- Evaluate CURRENT_DATE in the same zone as the site forms, scoped to these
-- calls. No global timezone, stored timestamps, signatures or grants change.
alter function public.submit_public_safety_acknowledgement(text,uuid,text,uuid,text,text,text,text,boolean)
  set timezone to 'America/Toronto';
alter function public.submit_public_safety_signature(text,uuid,text,uuid,text,text,text,text,boolean,jsonb,integer,integer,text)
  set timezone to 'America/Toronto';
alter function private.jgc_validate_employee_writeup(jsonb)
  set timezone to 'America/Toronto';

-- Defaults for inserts that omit a date. Explicit work dates remain unchanged.
alter table public.vacation_requests alter column request_date
  set default ((now() at time zone 'America/Toronto')::date);
alter table public.vehicle_inspection_records alter column inspection_date
  set default ((now() at time zone 'America/Toronto')::date);
