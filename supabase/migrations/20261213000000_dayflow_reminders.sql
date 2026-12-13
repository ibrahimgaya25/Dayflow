create table public.dayflow_push_devices (
  device_id text primary key,
  subscription jsonb not null,
  updated_at timestamptz not null default now()
);
create unique index dayflow_device_endpoint on public.dayflow_push_devices ((subscription->>'endpoint'));

create table public.dayflow_push_jobs (
  device_id text references public.dayflow_push_devices on delete cascade,
  due_at timestamptz not null,
  claimed_until timestamptz,
  sent_at timestamptz,
  primary key (device_id, due_at)
);

create index dayflow_push_due on public.dayflow_push_jobs (due_at)
  where sent_at is null;

alter table public.dayflow_push_devices enable row level security;
alter table public.dayflow_push_jobs enable row level security;
revoke all on public.dayflow_push_devices, public.dayflow_push_jobs from anon, authenticated;
grant select, insert, update, delete on public.dayflow_push_devices, public.dayflow_push_jobs to service_role;

create function public.dayflow_sync_reminders(
  p_device text, p_subscription jsonb, p_due timestamptz[]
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
  where device_id = p_device and sent_at is null and not (due_at = any(p_due));
  insert into public.dayflow_push_jobs (device_id, due_at)
  select p_device, due from unnest(p_due) as due
  on conflict do nothing;
end;
$$;

create function public.dayflow_claim_reminders()
returns table (device_id text, due_at timestamptz, subscription jsonb)
language sql set search_path = '' as $$
  with candidates as (
    select j.device_id, j.due_at from public.dayflow_push_jobs j
    where j.sent_at is null and j.due_at <= now()
      and j.due_at > now() - interval '10 minutes'
      and (j.claimed_until is null or j.claimed_until < now())
    order by j.due_at
    limit 50
    for update skip locked
  ), claimed as (
    update public.dayflow_push_jobs j set claimed_until = now() + interval '2 minutes'
    from candidates c where j.device_id = c.device_id and j.due_at = c.due_at
    returning j.device_id, j.due_at
  )
  select c.device_id, c.due_at, d.subscription
  from claimed c join public.dayflow_push_devices d using (device_id);
$$;

revoke execute on function public.dayflow_sync_reminders(text, jsonb, timestamptz[]) from public, anon, authenticated;
revoke execute on function public.dayflow_claim_reminders() from public, anon, authenticated;
grant execute on function public.dayflow_sync_reminders(text, jsonb, timestamptz[]) to service_role;
grant execute on function public.dayflow_claim_reminders() to service_role;

create function public.dayflow_push_config()
returns jsonb language sql security definer set search_path = '' as $$
  select jsonb_object_agg(name, decrypted_secret) from vault.decrypted_secrets
  where name in ('dayflow_vapid_public', 'dayflow_vapid_private', 'dayflow_cron_secret');
$$;
revoke execute on function public.dayflow_push_config() from public, anon, authenticated;
grant execute on function public.dayflow_push_config() to service_role;
