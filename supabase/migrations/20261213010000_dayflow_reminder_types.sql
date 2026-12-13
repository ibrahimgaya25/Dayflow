alter table public.dayflow_push_devices add column last_test_at timestamptz;
alter table public.dayflow_push_jobs
  add column kind text not null default 'task' check (kind in ('task', 'summary', 'test')),
  add column task_count integer check (task_count between 0 and 10000),
  drop constraint dayflow_push_jobs_pkey,
  add primary key (device_id, due_at, kind);

create function public.dayflow_sync_schedule(
  p_device text, p_subscription jsonb, p_due timestamptz[], p_summary jsonb
) returns void language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_device, 0));
  if p_subscription is null then
    delete from public.dayflow_push_devices where device_id = p_device;
    return;
  end if;
  insert into public.dayflow_push_devices (device_id, subscription)
    values (p_device, p_subscription)
    on conflict (device_id) do update set subscription = excluded.subscription, updated_at = now();
  delete from public.dayflow_push_jobs
    where device_id = p_device and kind = 'task' and sent_at is null and not (due_at = any(p_due));
  insert into public.dayflow_push_jobs (device_id, due_at)
    select p_device, due from unnest(p_due) as due on conflict do nothing;
  delete from public.dayflow_push_jobs
    where device_id = p_device and kind = 'summary' and sent_at is null
      and not exists (
        select 1 from jsonb_to_recordset(p_summary) as s(due timestamptz, count int)
        where s.due = due_at
      );
  insert into public.dayflow_push_jobs (device_id, due_at, kind, task_count)
    select p_device, s.due, 'summary', s.count
    from jsonb_to_recordset(p_summary) as s(due timestamptz, count int)
    on conflict (device_id, due_at, kind) do update set task_count = excluded.task_count
    where dayflow_push_jobs.sent_at is null;
end;
$$;

create function public.dayflow_queue_test(p_device text)
returns boolean language plpgsql set search_path = '' as $$
begin
  update public.dayflow_push_devices set last_test_at = now()
    where device_id = p_device and (last_test_at is null or last_test_at < now() - interval '2 minutes');
  if not found then return false; end if;
  insert into public.dayflow_push_jobs (device_id, due_at, kind)
    values (p_device, now() + interval '20 seconds', 'test');
  return true;
end;
$$;

create function public.dayflow_claim_schedule()
returns table (device_id text, due_at timestamptz, subscription jsonb, kind text, task_count integer)
language sql set search_path = '' as $$
  with candidates as (
    select j.device_id, j.due_at, j.kind from public.dayflow_push_jobs j
    where j.sent_at is null and j.due_at <= now()
      and j.due_at > now() - interval '10 minutes'
      and (j.claimed_until is null or j.claimed_until < now())
    order by j.due_at limit 50 for update skip locked
  ), claimed as (
    update public.dayflow_push_jobs j set claimed_until = now() + interval '2 minutes'
    from candidates c where (j.device_id, j.due_at, j.kind) = (c.device_id, c.due_at, c.kind)
    returning j.device_id, j.due_at, j.kind, j.task_count
  )
  select c.device_id, c.due_at, d.subscription, c.kind, c.task_count
  from claimed c join public.dayflow_push_devices d using (device_id);
$$;

revoke execute on function public.dayflow_sync_schedule(text,jsonb,timestamptz[],jsonb),
  public.dayflow_queue_test(text), public.dayflow_claim_schedule() from public, anon, authenticated;
grant execute on function public.dayflow_sync_schedule(text,jsonb,timestamptz[],jsonb),
  public.dayflow_queue_test(text), public.dayflow_claim_schedule() to service_role;
