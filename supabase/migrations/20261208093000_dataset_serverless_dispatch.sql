-- Request-driven dataset processing for Vercel. No always-on worker or local journal.
begin;

create extension if not exists pg_net;
create extension if not exists pg_cron with schema pg_catalog;

create table private.dataset_serverless_runtime (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  worker_url text,
  worker_secret text,
  check (not enabled or (
    worker_url is not null and worker_secret is not null
    and worker_url ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)+/api/internal/dataset-worker$'
    and length(worker_secret) >= 32
  ))
);
alter table private.dataset_serverless_runtime enable row level security;
revoke all on private.dataset_serverless_runtime from public, anon, authenticated;

create table private.dataset_pipeline_lease (
  singleton boolean primary key default true check (singleton),
  lease_id uuid,
  expires_at timestamptz
);
alter table private.dataset_pipeline_lease enable row level security;
revoke all on private.dataset_pipeline_lease from public, anon, authenticated;
insert into private.dataset_pipeline_lease (singleton) values (true);
insert into private.dataset_serverless_runtime (singleton) values (true);

create function public.dataset_acquire_pipeline_lease(p_lease_id uuid, p_seconds integer default 360)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_lease_id is null or p_seconds is null or p_seconds < 300 or p_seconds > 600 then
    raise exception 'Invalid pipeline lease' using errcode = '22023';
  end if;
  update private.dataset_pipeline_lease
    set lease_id = p_lease_id, expires_at = now() + make_interval(secs => p_seconds)
    where singleton and (lease_id is null or expires_at <= now());
  return found;
end;
$$;
revoke all on function public.dataset_acquire_pipeline_lease(uuid, integer) from public, anon, authenticated;
grant execute on function public.dataset_acquire_pipeline_lease(uuid, integer) to service_role;

create function public.dataset_release_pipeline_lease(p_lease_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  update private.dataset_pipeline_lease set lease_id = null, expires_at = null
    where singleton and lease_id = p_lease_id;
end;
$$;
revoke all on function public.dataset_release_pipeline_lease(uuid) from public, anon, authenticated;
grant execute on function public.dataset_release_pipeline_lease(uuid) to service_role;

create function private.dataset_dispatch_worker()
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  cfg private.dataset_serverless_runtime%rowtype;
  request_id bigint;
begin
  select * into cfg from private.dataset_serverless_runtime where singleton;
  if not found or not cfg.enabled then return null; end if;
  if exists (
    select 1 from private.dataset_pipeline_lease
    where singleton and lease_id is not null and expires_at > now()
  ) then return null; end if;
  if not (
    exists (select 1 from public.dataset_preprocessing_jobs j
      join public.dataset_contributions c on c.id = j.contribution_id
      where c.deleted_at is null and c.status = 'APPROVED' and c.raw_retention_state = 'RETAINED'
        and (j.status = 'QUEUED' or (j.status = 'PROCESSING' and j.lease_expires_at < now())))
    or exists (select 1 from public.dataset_exports
      where processing_state = 'QUEUED' or (processing_state = 'PROCESSING' and lease_expires_at < now()))
    or exists (select 1 from public.dataset_contributions
      where raw_retention_state = 'PURGE_PENDING' and deleted_at is null)
  ) then return null; end if;
  select net.http_post(
    url := cfg.worker_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Authorization', 'Bearer ' || cfg.worker_secret,
                                 'Content-Type', 'application/json'),
    timeout_milliseconds := 300000
  ) into request_id;
  return request_id;
end;
$$;
revoke all on function private.dataset_dispatch_worker() from public, anon, authenticated;

create function public.dataset_configure_serverless_worker(p_url text, p_secret text, p_enabled boolean default true)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  update private.dataset_serverless_runtime
    set worker_url = p_url, worker_secret = p_secret, enabled = p_enabled
    where singleton;
  perform private.dataset_dispatch_worker();
end;
$$;
revoke all on function public.dataset_configure_serverless_worker(text, text, boolean) from public, anon, authenticated;
grant execute on function public.dataset_configure_serverless_worker(text, text, boolean) to service_role;

create function private.dataset_notify_serverless_worker()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.dataset_dispatch_worker();
  return new;
end;
$$;
revoke all on function private.dataset_notify_serverless_worker() from public, anon, authenticated;

create trigger dataset_preprocessing_dispatch
  after insert or update of status on public.dataset_preprocessing_jobs
  for each row when (new.status = 'QUEUED')
  execute function private.dataset_notify_serverless_worker();
create trigger dataset_export_dispatch
  after insert or update of processing_state on public.dataset_exports
  for each row when (new.processing_state = 'QUEUED')
  execute function private.dataset_notify_serverless_worker();

-- Recovery only sends an HTTP request when durable work exists. Idle projects
-- incur no worker invocation. The pipeline lease serializes all instances.
select cron.schedule('signify-dataset-worker', '* * * * *', 'select private.dataset_dispatch_worker();');

notify pgrst, 'reload schema';
commit;
