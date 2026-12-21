// Run with JGC_PGLITE_MODULE pointing to the local @electric-sql/pglite installation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require(process.env.JGC_PGLITE_MODULE || '@electric-sql/pglite');
const sql = suffix => {
  const dir = 'supabase/migrations/';
  return fs.readFileSync(dir + fs.readdirSync(dir).find(n => n.endsWith(suffix)), 'utf8');
};

(async () => {
  const db = new PGlite();
  const dates = sql('_tm_work_order_reminders_1016.sql');
  const key = n => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema private;
    grant usage on schema private, auth to authenticated;
    create function auth.uid() returns uuid language sql as $$
      select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table profiles(id uuid, role text, account_status text);
    create table work_order_labour_workers(id uuid, profile_id uuid, approved bool);
    create table employee_feature_access(worker_id uuid, feature_key text, enabled bool);
    create table jobs(id uuid, job_number text, job_name text, active bool);
    create table timesheet_entries(profile_id uuid, week_start date, day_of_week text,
      job_number text, job_name text, entry_type text, hours numeric);
    create table previous_timesheet_weeks(profile_id uuid, entries jsonb);
    create function public.is_admin() returns boolean language sql as $$
      select auth.uid() = '${key(1)}'::uuid $$;
    create function private.jgc_has_full_portal_access() returns boolean language sql as $$
      select exists(select 1 from public.profiles where id=auth.uid() and account_status='approved') $$;
    ${dates.slice(dates.indexOf('create function private.tm_wo_date('), dates.indexOf('create function private.refresh_tm_wo_week('))}
    insert into jobs values ('${key(100)}','26108','Dome',true), ('${key(101)}','26109','Shop',true);
    insert into profiles select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
      case when n=1 then 'admin' else 'worker' end,
      case when n=4 then 'inactive' else 'approved' end from generate_series(1,9) n;
    insert into work_order_labour_workers select ('10000000-' || substr(id::text,10))::uuid,id,id<>'${key(6)}' from profiles;
    insert into employee_feature_access select id,'work_orders',profile_id<>'${key(5)}' from work_order_labour_workers;
    insert into timesheet_entries values
      ('${key(2)}','2026-12-06','Thursday','26108','Old name','work',3),
      ('${key(2)}','2026-12-06','Thursday','26108','Dome','Work',2),
      ('${key(3)}','2026-12-06','Wednesday','26108','Dome','work',8),
      ('${key(4)}','2026-12-06','Thursday','26108','Dome','work',8),
      ('${key(5)}','2026-12-06','Thursday','26108','Dome','work',8),
      ('${key(6)}','2026-12-06','Thursday','26108','Dome','work',8),
      ('${key(7)}','2026-12-06','Thursday','26108','Dome','sick',8),
      ('${key(7)}','2026-12-06','Thursday','26108','Dome','work',0),
      ('${key(7)}','2026-12-06','Thursday','26109','Dome','work',8),
      ('${key(8)}','2026-12-06','Thursday','','Dome','work',4);
    insert into previous_timesheet_weeks values
      ('${key(3)}','[{"jobNumber":"26108","day":"Thursday","weekStartValue":"2026-12-06","hours":"4.25","entryType":"work"}]'),
      ('${key(7)}','[{"jobNumber":"26108","day":"Thursday","weekStartValue":"2026-12-06","hours":8,"entryType":"vacation"},
                    {"jobNumber":"26108","day":"Thursday","weekStartValue":"2026-12-06","hours":"invalid"}]'),
      ('${key(9)}','[{"job_number":"26108","day_of_week":"Thursday","week_start":"2026-12-03","hours":8}]');
  `);
  await db.exec(sql('_work_order_timesheet_crew.sql'));
  const matches = async (job = 100, date = '2026-12-10') => {
    const {rows} = await db.query('select * from public.work_order_timesheet_crew($1,$2) order by 1', [key(job), date]);
    return rows.map(row => {
      assert.deepEqual(Object.keys(row), ['worker_id']);
      return Number(row.worker_id.slice(-3));
    });
  };
  const login = n => db.exec("set request.jwt.claim.sub = '" + key(n) + "'");
  await db.exec('set role anon');
  await assert.rejects(matches(), /permission denied/);
  await db.exec('set role authenticated');
  await assert.rejects(matches(), /access required/);
  for (const n of [4,5,6]) {
    await login(n);
    await assert.rejects(matches(), /access required/);
  }
  await login(2);
  await assert.rejects(db.query('select * from timesheet_entries'), /permission denied/);
  assert.deepEqual(await matches(), [2,3,8]);
  assert.deepEqual(await matches(100,'2026-12-09'), [3]);
  assert.deepEqual(await matches(100,'2026-12-03'), [9]);
  assert.deepEqual(await matches(100,'2026-12-11'), []);
  assert.deepEqual(await matches(101), [7]);
  assert.deepEqual(await matches(102), []);
  await db.exec(`reset role; insert into jobs values ('${key(103)}','26110','Dome',true);
    update previous_timesheet_weeks set entries='[]' where profile_id='${key(3)}'; set role authenticated`);
  await login(1);
  assert.deepEqual(await matches(), [2]);
  await db.close();
  console.log('Work order crew checks passed for current time, submitted time, corrections, job/date filters and access controls.');
})().catch(error => { console.error(error); process.exitCode = 1; });
