-- Post-approval preprocessing queue, verified dataset exports, and raw video retention lifecycle.
-- Preserves role separation: contributors submit, curators review, admins monitor/retry/export.
begin;

-- 1. Private bucket for preprocessed frame + JSON bundles (backend service_role only).
insert into storage.buckets (id, name, public)
values ('dataset-preprocessed-artifacts', 'dataset-preprocessed-artifacts', false)
on conflict (id) do nothing;

do $$
begin
  if exists (
    select 1 from storage.buckets
    where id = 'dataset-preprocessed-artifacts' and public
  ) then
    raise exception 'Preprocessed artifact bucket conflicts with an existing public bucket';
  end if;
end;
$$;

-- 2. Extend dataset_contributions with raw video retention tracking.
alter table public.dataset_contributions
  add column raw_retention_state text not null default 'RETAINED'
    check (raw_retention_state in ('RETAINED', 'PURGE_PENDING', 'PURGED')),
  add column raw_video_purged_at timestamptz,
  add column raw_video_purged_by_export_id uuid
    references public.dataset_exports(id) on delete restrict;

alter table public.dataset_contributions
  add constraint dataset_contributions_raw_retention_consistency check (
    (raw_retention_state = 'PURGED') = (
      raw_video_purged_at is not null and raw_video_purged_by_export_id is not null
    )
  );

create index dataset_contributions_raw_purge_pending
  on public.dataset_contributions (updated_at)
  where raw_retention_state = 'PURGE_PENDING' and deleted_at is null;

create or replace function private.dataset_check_ingestion()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare p public.dataset_video_policies%rowtype;
begin
  if new.status <> 'PENDING' or new.final_label_id is not null or new.current_review_id is not null
    or new.rejection_reason is not null or new.deleted_at is not null or new.revision <> 1
    or new.raw_retention_state <> 'RETAINED' or new.raw_video_purged_at is not null
    or new.raw_video_purged_by_export_id is not null then
    raise exception 'Contributions must enter as active, unreviewed PENDING candidates' using errcode = '23514';
  end if;
  select * into p from public.dataset_video_policies where id = new.video_policy_id;
  if not found or not p.is_active then
    raise exception 'An active pilot-approved video policy is required' using errcode = '23514';
  end if;
  if new.size_bytes > p.max_size_bytes or new.duration_ms < p.min_duration_ms
    or new.duration_ms > p.max_duration_ms or least(new.width, new.height) < p.min_short_side_px
    or greatest(new.width, new.height) > p.max_long_side_px
    or not (new.mime_type = any(p.allowed_mime_types)) then
    raise exception 'Video metadata does not satisfy its policy' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- 3. Durable preprocessing queue & artifact verification table (separated from curation status).
create table public.dataset_preprocessing_jobs (
  contribution_id uuid primary key references public.dataset_contributions(id) on delete restrict,
  review_id uuid not null,
  review_decision text not null default 'APPROVED' check (review_decision = 'APPROVED'),
  status text not null default 'QUEUED' check (status in ('QUEUED', 'PROCESSING', 'READY', 'FAILED')),
  preprocess_version text not null default 'bisindo.frames.v1'
    check (nullif(btrim(preprocess_version), '') is not null),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  worker_lease_id uuid,
  lease_expires_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  artifact_bucket_id text not null default 'dataset-preprocessed-artifacts'
    check (artifact_bucket_id = 'dataset-preprocessed-artifacts'),
  artifact_object_path text unique,
  artifact_sha256 text check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  artifact_size_bytes bigint check (artifact_size_bytes > 0),
  frame_count integer check (frame_count > 0),
  target_fps numeric(5,2) check (target_fps > 0),
  output_width integer check (output_width > 0),
  output_height integer check (output_height > 0),
  frame_format text check (frame_format in ('jpeg', 'webp')),
  frames_json_sha256 text check (frames_json_sha256 ~ '^[0-9a-f]{64}$'),
  integrity_verified_at timestamptz,
  error_code text,
  error_message text,
  last_retry_by uuid references public.profiles(user_id) on delete restrict,
  last_retry_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (contribution_id, review_id, review_decision)
    references public.dataset_curation_reviews(contribution_id, id, decision) on delete restrict,
  check (
    artifact_object_path is null
    or artifact_object_path = contribution_id::text || '/' || preprocess_version || '/preprocessed.tar.gz'
  ),
  check (status <> 'QUEUED' or (worker_lease_id is null and lease_expires_at is null)),
  check (status <> 'PROCESSING' or (
    worker_lease_id is not null and lease_expires_at is not null and started_at is not null
  )),
  check (status <> 'READY' or (
    artifact_object_path is not null and artifact_sha256 is not null and artifact_size_bytes is not null
    and frame_count is not null and target_fps is not null and output_width is not null
    and output_height is not null and frame_format is not null and frames_json_sha256 is not null
    and integrity_verified_at is not null and completed_at is not null
    and error_code is null and error_message is null
    and worker_lease_id is null and lease_expires_at is null
  )),
  check (status <> 'FAILED' or (
    nullif(btrim(error_code), '') is not null and nullif(btrim(error_message), '') is not null
    and worker_lease_id is null and lease_expires_at is null
  ))
);

create index dataset_preprocessing_jobs_queue
  on public.dataset_preprocessing_jobs (status, created_at);
create index dataset_preprocessing_jobs_lease
  on public.dataset_preprocessing_jobs (lease_expires_at)
  where status = 'PROCESSING';

-- Backfill QUEUED preprocessing jobs for any pre-existing active APPROVED contributions.
insert into public.dataset_preprocessing_jobs (contribution_id, review_id, status)
select c.id, c.current_review_id, 'QUEUED'
from public.dataset_contributions c
where c.status = 'APPROVED' and c.deleted_at is null and c.current_review_id is not null
on conflict (contribution_id) do nothing;

-- 4. Extend dataset_exports and dataset_export_items for verified preprocessed archives.
alter table public.dataset_exports
  add column worker_lease_id uuid,
  add column lease_expires_at timestamptz,
  add column archive_size_bytes bigint check (archive_size_bytes > 0),
  add column total_preprocessed_bytes bigint not null default 0 check (total_preprocessed_bytes >= 0),
  add column verified_at timestamptz,
  add column purge_raw_on_verify boolean not null default true,
  add column raw_purge_completed_count integer not null default 0 check (raw_purge_completed_count >= 0),
  add column raw_purge_failed_count integer not null default 0 check (raw_purge_failed_count >= 0);

alter table public.dataset_exports
  add constraint dataset_exports_ready_verified check (
    processing_state <> 'READY' or (verified_at is not null and archive_size_bytes is not null)
  ),
  add constraint dataset_exports_processing_lease check (
    processing_state <> 'PROCESSING' or (worker_lease_id is not null and lease_expires_at is not null)
  );

alter table public.dataset_export_items
  add column preprocessing_version text not null default 'bisindo.frames.v1'
    check (nullif(btrim(preprocessing_version), '') is not null),
  add column artifact_object_path text not null,
  add column artifact_sha256 text not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  add column artifact_size_bytes bigint not null check (artifact_size_bytes > 0),
  add column frame_count integer not null check (frame_count > 0);

create or replace function private.dataset_check_export_requester()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where user_id = new.requested_by and role = 'admin') then
    raise exception 'Export requester must be an administrator' using errcode = '42501';
  end if;
  if new.processing_state <> 'QUEUED' or new.archive_object_path is not null
    or new.archive_sha256 is not null or new.archive_size_bytes is not null
    or new.completed_at is not null or new.verified_at is not null
    or new.item_count <> 0 or new.total_source_bytes <> 0 or new.total_preprocessed_bytes <> 0
    or new.worker_lease_id is not null or new.lease_expires_at is not null then
    raise exception 'Exports must start QUEUED without artifacts' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function private.dataset_snapshot_export_item()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  c public.dataset_contributions%rowtype;
  j public.dataset_preprocessing_jobs%rowtype;
begin
  perform 1 from public.dataset_exports where id = new.export_id and processing_state = 'QUEUED' for update;
  if not found then
    raise exception 'Export must exist and be QUEUED' using errcode = '23514';
  end if;
  select * into c from public.dataset_contributions where id = new.contribution_id for update;
  if not found or c.status <> 'APPROVED' or c.deleted_at is not null then
    raise exception 'Only active APPROVED contributions can enter an export' using errcode = '23514';
  end if;
  select * into j from public.dataset_preprocessing_jobs where contribution_id = c.id for share;
  if not found or j.status <> 'READY' or j.review_id is distinct from c.current_review_id
    or j.integrity_verified_at is null or j.artifact_object_path is null or j.artifact_sha256 is null then
    raise exception 'Contribution preprocessing must be READY before export' using errcode = '23514';
  end if;

  new.review_id := c.current_review_id;
  new.review_decision := 'APPROVED';
  new.final_label_id := c.final_label_id;
  new.contribution_revision := c.revision;
  new.source_object_path := c.video_object_path;
  new.source_sha256 := c.source_sha256;
  new.consent_version := c.consent_version;
  new.preprocessing_version := j.preprocess_version;
  new.artifact_object_path := j.artifact_object_path;
  new.artifact_sha256 := j.artifact_sha256;
  new.artifact_size_bytes := j.artifact_size_bytes;
  new.frame_count := j.frame_count;
  new.metadata_snapshot := jsonb_build_object(
    'size_bytes', c.size_bytes, 'duration_ms', c.duration_ms, 'width', c.width, 'height', c.height,
    'fps', c.fps, 'mime_type', c.mime_type, 'container', c.container, 'codec', c.codec,
    'signer_pseudonym', c.signer_pseudonym, 'recording_session_id', c.recording_session_id,
    'video_policy_id', c.video_policy_id, 'consented_at', c.consented_at,
    'approved_at', (select r.created_at from public.dataset_curation_reviews r where r.id = c.current_review_id),
    'label_code', (select l.code from public.dataset_labels l where l.id = c.final_label_id),
    'label_display_name', (select l.display_name from public.dataset_labels l where l.id = c.final_label_id),
    'preprocessing_version', j.preprocess_version, 'artifact_sha256', j.artifact_sha256,
    'artifact_size_bytes', j.artifact_size_bytes, 'frame_count', j.frame_count,
    'target_fps', j.target_fps, 'output_width', j.output_width, 'output_height', j.output_height,
    'frame_format', j.frame_format, 'frames_json_sha256', j.frames_json_sha256,
    'integrity_verified_at', j.integrity_verified_at
  );
  return new;
end;
$$;

create or replace function private.dataset_can_download_export(p_object_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_dataset_admin() and exists (
    select 1 from public.dataset_exports e
    where e.archive_object_path = p_object_path and e.requested_by = (select auth.uid())
      and e.processing_state = 'READY' and e.verified_at is not null and e.item_count > 0
      and e.item_count = (select count(*) from public.dataset_export_items i where i.export_id = e.id)
      and not exists (
        select 1 from public.dataset_export_items i
        join public.dataset_contributions c on c.id = i.contribution_id
        join public.dataset_preprocessing_jobs j on j.contribution_id = i.contribution_id
        where i.export_id = e.id and (
          c.deleted_at is not null or c.status <> 'APPROVED'
          or c.current_review_id is distinct from i.review_id
          or c.final_label_id is distinct from i.final_label_id
          or c.source_sha256 is distinct from i.source_sha256
          or c.consent_version is distinct from i.consent_version
          or j.status <> 'READY'
          or j.artifact_sha256 is distinct from i.artifact_sha256
        )
      )
  );
$$;

-- 5. Atomically enqueue preprocessing inside the curator approval transaction.
create or replace function private.dataset_review_contribution(
  p_contribution_id uuid, p_expected_revision integer, p_decision text,
  p_final_label_id uuid default null, p_reason text default null
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c public.dataset_contributions%rowtype;
  v_review_id uuid := gen_random_uuid();
  v_reason text := nullif(btrim(p_reason), '');
begin
  if not private.is_dataset_curator() then
    raise exception 'An explicitly authorized curator is required' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('APPROVED', 'REJECTED') then
    raise exception 'Invalid curation decision' using errcode = '22023';
  end if;
  if p_decision = 'REJECTED' and (v_reason is null or p_final_label_id is not null) then
    raise exception 'REJECTED requires a reason and no final label' using errcode = '22023';
  end if;
  if p_decision = 'APPROVED' and not exists (
    select 1 from public.dataset_labels where id = p_final_label_id and is_active
  ) then
    raise exception 'APPROVED requires an active final label' using errcode = '22023';
  end if;
  select * into c from public.dataset_contributions where id = p_contribution_id for update;
  if not found or c.deleted_at is not null then
    raise exception 'Active contribution not found' using errcode = '22023';
  end if;
  if c.revision is distinct from p_expected_revision then
    raise exception 'Contribution revision changed' using errcode = '40001';
  end if;
  insert into public.dataset_curation_reviews
    (id, contribution_id, curator_id, decision, final_label_id, reason, contribution_revision)
  values (v_review_id, c.id, auth.uid(), p_decision, p_final_label_id, v_reason, c.revision + 1);
  update public.dataset_contributions set
    status = p_decision, final_label_id = p_final_label_id,
    rejection_reason = case when p_decision = 'REJECTED' then v_reason else null end,
    current_review_id = v_review_id, revision = c.revision + 1, updated_at = now()
  where id = c.id;
  if p_decision = 'APPROVED' then
    insert into public.dataset_preprocessing_jobs (contribution_id, review_id, status)
    values (c.id, v_review_id, 'QUEUED')
    on conflict (contribution_id) do update set
      review_id = excluded.review_id,
      status = 'QUEUED',
      attempt_count = 0,
      worker_lease_id = null,
      lease_expires_at = null,
      started_at = null,
      completed_at = null,
      artifact_object_path = null,
      artifact_sha256 = null,
      artifact_size_bytes = null,
      frame_count = null,
      target_fps = null,
      output_width = null,
      output_height = null,
      frame_format = null,
      frames_json_sha256 = null,
      integrity_verified_at = null,
      error_code = null,
      error_message = null,
      updated_at = now();
  end if;
  insert into public.dataset_notifications
    (user_id, kind, contribution_id, review_id, review_decision, payload)
  values (c.user_id, 'CURATION_DECISION', c.id, v_review_id, p_decision,
    jsonb_build_object('decision', p_decision, 'final_label_id', p_final_label_id, 'reason', v_reason));
  return jsonb_build_object(
    'contribution_id', c.id, 'review_id', v_review_id,
    'status', p_decision, 'revision', c.revision + 1,
    'preprocessing_status', case when p_decision = 'APPROVED' then 'QUEUED' else null end
  );
end;
$$;

-- 6. Admin RPCs: retry failed preprocessing & create manual verified export.
create or replace function private.dataset_retry_preprocessing(p_contribution_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c public.dataset_contributions%rowtype;
  j public.dataset_preprocessing_jobs%rowtype;
begin
  if not private.is_dataset_admin() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  select * into c from public.dataset_contributions where id = p_contribution_id for update;
  if not found or c.deleted_at is not null or c.status <> 'APPROVED' then
    raise exception 'Active APPROVED contribution required' using errcode = '22023';
  end if;
  if c.raw_retention_state <> 'RETAINED' then
    raise exception 'Raw video already purged; reprocessing unavailable' using errcode = '23514';
  end if;
  select * into j from public.dataset_preprocessing_jobs where contribution_id = c.id for update;
  if not found then
    insert into public.dataset_preprocessing_jobs (contribution_id, review_id, status, last_retry_by, last_retry_at)
    values (c.id, c.current_review_id, 'QUEUED', auth.uid(), now())
    returning * into j;
  elsif j.status = 'FAILED' or (j.status = 'PROCESSING' and j.lease_expires_at < now()) then
    update public.dataset_preprocessing_jobs set
      status = 'QUEUED',
      worker_lease_id = null,
      lease_expires_at = null,
      error_code = null,
      error_message = null,
      last_retry_by = auth.uid(),
      last_retry_at = now(),
      updated_at = now()
    where contribution_id = c.id
    returning * into j;
  else
    raise exception 'Only FAILED or expired preprocessing jobs can be retried' using errcode = '23514';
  end if;
  return jsonb_build_object(
    'contribution_id', j.contribution_id,
    'status', j.status,
    'attempt_count', j.attempt_count,
    'last_retry_at', j.last_retry_at
  );
end;
$$;

create or replace function private.dataset_create_export(
  p_contribution_ids uuid[],
  p_purge_raw_on_verify boolean default true,
  p_manifest_version text default 'bisindo.frames.v1'
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_export_id uuid := gen_random_uuid();
  v_ids uuid[];
  v_cid uuid;
  v_count integer;
begin
  if not private.is_dataset_admin() then
    raise exception 'Administrator required' using errcode = '42501';
  end if;
  if p_contribution_ids is null or cardinality(p_contribution_ids) = 0 then
    raise exception 'At least one contribution is required' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_contribution_ids) as x where x is not null;
  v_count := coalesce(cardinality(v_ids), 0);
  if v_count = 0 or v_count > 50 or v_count <> cardinality(p_contribution_ids) then
    raise exception 'Provide 1 to 50 unique contributions for export' using errcode = '22023';
  end if;
  insert into public.dataset_exports (id, requested_by, processing_state, manifest_version, purge_raw_on_verify)
  values (v_export_id, auth.uid(), 'QUEUED', coalesce(nullif(btrim(p_manifest_version), ''), 'bisindo.frames.v1'),
          coalesce(p_purge_raw_on_verify, true));
  foreach v_cid in array v_ids loop
    insert into public.dataset_export_items (export_id, contribution_id)
    values (v_export_id, v_cid);
  end loop;
  update public.dataset_exports e set
    item_count = v_count,
    total_source_bytes = (
      select coalesce(sum((i.metadata_snapshot->>'size_bytes')::bigint), 0)
      from public.dataset_export_items i where i.export_id = v_export_id
    ),
    total_preprocessed_bytes = (
      select coalesce(sum(i.artifact_size_bytes), 0)
      from public.dataset_export_items i where i.export_id = v_export_id
    )
  where e.id = v_export_id;
  return jsonb_build_object(
    'id', v_export_id,
    'processing_state', 'QUEUED',
    'item_count', v_count,
    'purge_raw_on_verify', coalesce(p_purge_raw_on_verify, true)
  );
end;
$$;

-- 7. Worker-only RPCs (service_role only, crash-recoverable leases & verified retention purge).
create or replace function private.dataset_claim_next_preprocessing_job(
  p_lease_id uuid,
  p_lease_seconds integer default 180,
  p_max_attempts integer default 3
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  j public.dataset_preprocessing_jobs%rowtype;
  c public.dataset_contributions%rowtype;
  l public.dataset_labels%rowtype;
  v_lease_secs integer := greatest(30, least(coalesce(p_lease_seconds, 180), 900));
  v_max integer := greatest(1, least(coalesce(p_max_attempts, 3), 10));
begin
  -- Recover expired leases from crashed/restarted workers.
  update public.dataset_preprocessing_jobs set
    status = case when attempt_count >= v_max then 'FAILED' else 'QUEUED' end,
    worker_lease_id = null,
    lease_expires_at = null,
    error_code = case when attempt_count >= v_max then 'worker_lease_expired' else null end,
    error_message = case when attempt_count >= v_max
      then 'Preprocessing terhenti melewati batas waktu pemrosesan. Gunakan Retry setelah memeriksa video.' else null end,
    updated_at = now()
  where status = 'PROCESSING' and lease_expires_at < now();

  select pj.* into j
  from public.dataset_preprocessing_jobs pj
  join public.dataset_contributions dc on dc.id = pj.contribution_id
  where pj.status = 'QUEUED'
    and dc.status = 'APPROVED'
    and dc.deleted_at is null
    and dc.raw_retention_state = 'RETAINED'
  order by pj.created_at asc, pj.contribution_id asc
  for update of pj skip locked
  limit 1;

  if not found then
    return null;
  end if;

  update public.dataset_preprocessing_jobs set
    status = 'PROCESSING',
    attempt_count = j.attempt_count + 1,
    worker_lease_id = p_lease_id,
    lease_expires_at = now() + make_interval(secs => v_lease_secs),
    started_at = now(),
    error_code = null,
    error_message = null,
    updated_at = now()
  where contribution_id = j.contribution_id
  returning * into j;

  select * into c from public.dataset_contributions where id = j.contribution_id;
  select * into l from public.dataset_labels where id = c.final_label_id;

  return jsonb_build_object(
    'contribution_id', c.id,
    'review_id', j.review_id,
    'attempt_count', j.attempt_count,
    'worker_lease_id', j.worker_lease_id,
    'preprocess_version', j.preprocess_version,
    'video_bucket_id', c.video_bucket_id,
    'video_object_path', c.video_object_path,
    'size_bytes', c.size_bytes,
    'duration_ms', c.duration_ms,
    'width', c.width,
    'height', c.height,
    'fps', c.fps,
    'mime_type', c.mime_type,
    'container', c.container,
    'codec', c.codec,
    'source_sha256', c.source_sha256,
    'signer_pseudonym', c.signer_pseudonym,
    'final_label_id', c.final_label_id,
    'final_label_code', l.code,
    'final_label_display_name', l.display_name
  );
end;
$$;

create or replace function private.dataset_complete_preprocessing_job(
  p_contribution_id uuid,
  p_lease_id uuid,
  p_preprocess_version text,
  p_artifact_object_path text,
  p_artifact_sha256 text,
  p_artifact_size_bytes bigint,
  p_frame_count integer,
  p_target_fps numeric,
  p_output_width integer,
  p_output_height integer,
  p_frame_format text,
  p_frames_json_sha256 text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_updated integer;
begin
  update public.dataset_preprocessing_jobs set
    status = 'READY',
    preprocess_version = p_preprocess_version,
    worker_lease_id = null,
    lease_expires_at = null,
    completed_at = now(),
    artifact_object_path = p_artifact_object_path,
    artifact_sha256 = p_artifact_sha256,
    artifact_size_bytes = p_artifact_size_bytes,
    frame_count = p_frame_count,
    target_fps = p_target_fps,
    output_width = p_output_width,
    output_height = p_output_height,
    frame_format = p_frame_format,
    frames_json_sha256 = p_frames_json_sha256,
    integrity_verified_at = now(),
    error_code = null,
    error_message = null,
    updated_at = now()
  where contribution_id = p_contribution_id
    and status = 'PROCESSING'
    and worker_lease_id = p_lease_id;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function private.dataset_fail_preprocessing_job(
  p_contribution_id uuid,
  p_lease_id uuid,
  p_error_code text,
  p_error_message text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_updated integer;
begin
  update public.dataset_preprocessing_jobs set
    status = 'FAILED',
    worker_lease_id = null,
    lease_expires_at = null,
    error_code = coalesce(nullif(btrim(p_error_code), ''), 'preprocessing_failed'),
    error_message = coalesce(nullif(btrim(p_error_message), ''), 'Preprocessing video gagal diselesaikan.'),
    updated_at = now()
  where contribution_id = p_contribution_id
    and status = 'PROCESSING'
    and worker_lease_id = p_lease_id;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;

create or replace function private.dataset_claim_next_export_job(
  p_lease_id uuid,
  p_lease_seconds integer default 300
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  e public.dataset_exports%rowtype;
  v_lease_secs integer := greatest(60, least(coalesce(p_lease_seconds, 300), 1800));
begin
  update public.dataset_exports set
    processing_state = 'QUEUED',
    worker_lease_id = null,
    lease_expires_at = null
  where processing_state = 'PROCESSING' and lease_expires_at < now();

  select * into e
  from public.dataset_exports
  where processing_state = 'QUEUED'
  order by created_at asc, id asc
  for update skip locked
  limit 1;

  if not found then
    return null;
  end if;

  update public.dataset_exports set
    processing_state = 'PROCESSING',
    worker_lease_id = p_lease_id,
    lease_expires_at = now() + make_interval(secs => v_lease_secs),
    error_message = null
  where id = e.id
  returning * into e;

  return jsonb_build_object(
    'id', e.id,
    'requested_by', e.requested_by,
    'manifest_version', e.manifest_version,
    'item_count', e.item_count,
    'total_source_bytes', e.total_source_bytes,
    'total_preprocessed_bytes', e.total_preprocessed_bytes,
    'purge_raw_on_verify', e.purge_raw_on_verify,
    'worker_lease_id', e.worker_lease_id
  );
end;
$$;

create or replace function private.dataset_complete_export(
  p_export_id uuid,
  p_lease_id uuid,
  p_archive_object_path text,
  p_archive_sha256 text,
  p_archive_size_bytes bigint,
  p_item_count integer,
  p_total_source_bytes bigint,
  p_total_preprocessed_bytes bigint
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_requested_by uuid;
begin
  update public.dataset_exports set
    processing_state = 'READY',
    worker_lease_id = null,
    lease_expires_at = null,
    archive_object_path = p_archive_object_path,
    archive_sha256 = p_archive_sha256,
    archive_size_bytes = p_archive_size_bytes,
    item_count = p_item_count,
    total_source_bytes = p_total_source_bytes,
    total_preprocessed_bytes = p_total_preprocessed_bytes,
    verified_at = now(),
    completed_at = now(),
    error_message = null
  where id = p_export_id
    and processing_state = 'PROCESSING'
    and worker_lease_id = p_lease_id
  returning requested_by into v_requested_by;

  if v_requested_by is null then
    return false;
  end if;

  insert into public.dataset_notifications (user_id, kind, export_id, payload)
  values (v_requested_by, 'EXPORT_READY', p_export_id, jsonb_build_object(
    'item_count', p_item_count, 'archive_size_bytes', p_archive_size_bytes
  ))
  on conflict do nothing;

  return true;
end;
$$;

create or replace function private.dataset_fail_export(
  p_export_id uuid,
  p_lease_id uuid,
  p_error_message text
)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_requested_by uuid;
  v_msg text := coalesce(nullif(btrim(p_error_message), ''), 'Arsip ekspor gagal dibuat atau diverifikasi.');
begin
  update public.dataset_exports set
    processing_state = 'FAILED',
    worker_lease_id = null,
    lease_expires_at = null,
    error_message = v_msg,
    completed_at = now()
  where id = p_export_id
    and processing_state = 'PROCESSING'
    and worker_lease_id = p_lease_id
  returning requested_by into v_requested_by;

  if v_requested_by is null then
    return false;
  end if;

  insert into public.dataset_notifications (user_id, kind, export_id, payload)
  values (v_requested_by, 'EXPORT_FAILED', p_export_id, jsonb_build_object('error_message', v_msg))
  on conflict do nothing;

  return true;
end;
$$;

create or replace function private.dataset_mark_raw_purge_pending(p_export_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_rows jsonb;
begin
  if not exists (
    select 1 from public.dataset_exports
    where id = p_export_id and processing_state = 'READY'
      and verified_at is not null and archive_sha256 is not null and purge_raw_on_verify = true
  ) then
    raise exception 'Verified READY export with purge policy is required before raw video purge' using errcode = '23514';
  end if;

  with candidates as (
    select c.id, c.video_object_path
    from public.dataset_export_items i
    join public.dataset_contributions c on c.id = i.contribution_id
    join public.dataset_preprocessing_jobs j on j.contribution_id = c.id
    where i.export_id = p_export_id
      and c.status = 'APPROVED'
      and c.deleted_at is null
      and c.raw_retention_state = 'RETAINED'
      and j.status = 'READY'
      and j.integrity_verified_at is not null
      and j.artifact_sha256 = i.artifact_sha256
    for update of c
  ), updated as (
    update public.dataset_contributions c set
      raw_retention_state = 'PURGE_PENDING',
      updated_at = now()
    from candidates
    where c.id = candidates.id
    returning c.id, c.video_object_path
  )
  select coalesce(jsonb_agg(jsonb_build_object('contribution_id', id, 'video_object_path', video_object_path)), '[]'::jsonb)
  into v_rows
  from updated;

  return v_rows;
end;
$$;

create or replace function private.dataset_confirm_raw_purged(p_contribution_id uuid, p_export_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_updated integer;
begin
  if not exists (
    select 1
    from public.dataset_exports e
    join public.dataset_export_items i on i.export_id = e.id
    join public.dataset_preprocessing_jobs j on j.contribution_id = i.contribution_id
    where e.id = p_export_id and e.processing_state = 'READY' and e.verified_at is not null
      and i.contribution_id = p_contribution_id
      and j.status = 'READY' and j.integrity_verified_at is not null
  ) then
    raise exception 'Verified preprocessing and export required to confirm raw purge' using errcode = '23514';
  end if;

  update public.dataset_contributions set
    raw_retention_state = 'PURGED',
    raw_video_purged_at = now(),
    raw_video_purged_by_export_id = p_export_id,
    updated_at = now()
  where id = p_contribution_id
    and status = 'APPROVED'
    and raw_retention_state = 'PURGE_PENDING';
  get diagnostics v_updated = row_count;

  if v_updated = 1 then
    update public.dataset_exports set
      raw_purge_completed_count = raw_purge_completed_count + 1
    where id = p_export_id;
  end if;

  return v_updated = 1;
end;
$$;

create or replace function private.dataset_record_raw_purge_failure(p_export_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.dataset_exports set
    raw_purge_failed_count = raw_purge_failed_count + 1
  where id = p_export_id;
end;
$$;

-- 8. Public RPC wrappers with strict execute grants.
create or replace function public.dataset_retry_preprocessing(p_contribution_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_retry_preprocessing(p_contribution_id); $$;

create or replace function public.dataset_create_export(
  p_contribution_ids uuid[],
  p_purge_raw_on_verify boolean default true,
  p_manifest_version text default 'bisindo.frames.v1'
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_create_export(p_contribution_ids, p_purge_raw_on_verify, p_manifest_version); $$;

create or replace function public.dataset_claim_next_preprocessing_job(
  p_lease_id uuid, p_lease_seconds integer default 180, p_max_attempts integer default 3
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_claim_next_preprocessing_job(p_lease_id, p_lease_seconds, p_max_attempts); $$;

create or replace function public.dataset_complete_preprocessing_job(
  p_contribution_id uuid, p_lease_id uuid, p_preprocess_version text,
  p_artifact_object_path text, p_artifact_sha256 text, p_artifact_size_bytes bigint,
  p_frame_count integer, p_target_fps numeric, p_output_width integer, p_output_height integer,
  p_frame_format text, p_frames_json_sha256 text
)
returns boolean language sql security invoker set search_path = ''
as $$ select private.dataset_complete_preprocessing_job(
  p_contribution_id, p_lease_id, p_preprocess_version, p_artifact_object_path, p_artifact_sha256,
  p_artifact_size_bytes, p_frame_count, p_target_fps, p_output_width, p_output_height,
  p_frame_format, p_frames_json_sha256
); $$;

create or replace function public.dataset_fail_preprocessing_job(
  p_contribution_id uuid, p_lease_id uuid, p_error_code text, p_error_message text
)
returns boolean language sql security invoker set search_path = ''
as $$ select private.dataset_fail_preprocessing_job(p_contribution_id, p_lease_id, p_error_code, p_error_message); $$;

create or replace function public.dataset_claim_next_export_job(
  p_lease_id uuid, p_lease_seconds integer default 300
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_claim_next_export_job(p_lease_id, p_lease_seconds); $$;

create or replace function public.dataset_complete_export(
  p_export_id uuid, p_lease_id uuid, p_archive_object_path text, p_archive_sha256 text,
  p_archive_size_bytes bigint, p_item_count integer, p_total_source_bytes bigint, p_total_preprocessed_bytes bigint
)
returns boolean language sql security invoker set search_path = ''
as $$ select private.dataset_complete_export(
  p_export_id, p_lease_id, p_archive_object_path, p_archive_sha256,
  p_archive_size_bytes, p_item_count, p_total_source_bytes, p_total_preprocessed_bytes
); $$;

create or replace function public.dataset_fail_export(
  p_export_id uuid, p_lease_id uuid, p_error_message text
)
returns boolean language sql security invoker set search_path = ''
as $$ select private.dataset_fail_export(p_export_id, p_lease_id, p_error_message); $$;

create or replace function public.dataset_mark_raw_purge_pending(p_export_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_mark_raw_purge_pending(p_export_id); $$;

create or replace function public.dataset_confirm_raw_purged(p_contribution_id uuid, p_export_id uuid)
returns boolean language sql security invoker set search_path = ''
as $$ select private.dataset_confirm_raw_purged(p_contribution_id, p_export_id); $$;

create or replace function public.dataset_record_raw_purge_failure(p_export_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.dataset_record_raw_purge_failure(p_export_id); $$;

-- Revoke defaults and grant least privilege.
revoke all on function
  private.dataset_retry_preprocessing(uuid),
  public.dataset_retry_preprocessing(uuid),
  private.dataset_create_export(uuid[], boolean, text),
  public.dataset_create_export(uuid[], boolean, text),
  private.dataset_claim_next_preprocessing_job(uuid, integer, integer),
  public.dataset_claim_next_preprocessing_job(uuid, integer, integer),
  private.dataset_complete_preprocessing_job(uuid, uuid, text, text, text, bigint, integer, numeric, integer, integer, text, text),
  public.dataset_complete_preprocessing_job(uuid, uuid, text, text, text, bigint, integer, numeric, integer, integer, text, text),
  private.dataset_fail_preprocessing_job(uuid, uuid, text, text),
  public.dataset_fail_preprocessing_job(uuid, uuid, text, text),
  private.dataset_claim_next_export_job(uuid, integer),
  public.dataset_claim_next_export_job(uuid, integer),
  private.dataset_complete_export(uuid, uuid, text, text, bigint, integer, bigint, bigint),
  public.dataset_complete_export(uuid, uuid, text, text, bigint, integer, bigint, bigint),
  private.dataset_fail_export(uuid, uuid, text),
  public.dataset_fail_export(uuid, uuid, text),
  private.dataset_mark_raw_purge_pending(uuid),
  public.dataset_mark_raw_purge_pending(uuid),
  private.dataset_confirm_raw_purged(uuid, uuid),
  public.dataset_confirm_raw_purged(uuid, uuid),
  private.dataset_record_raw_purge_failure(uuid),
  public.dataset_record_raw_purge_failure(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  private.dataset_retry_preprocessing(uuid),
  public.dataset_retry_preprocessing(uuid),
  private.dataset_create_export(uuid[], boolean, text),
  public.dataset_create_export(uuid[], boolean, text)
to authenticated;

grant execute on function
  private.dataset_claim_next_preprocessing_job(uuid, integer, integer),
  public.dataset_claim_next_preprocessing_job(uuid, integer, integer),
  private.dataset_complete_preprocessing_job(uuid, uuid, text, text, text, bigint, integer, numeric, integer, integer, text, text),
  public.dataset_complete_preprocessing_job(uuid, uuid, text, text, text, bigint, integer, numeric, integer, integer, text, text),
  private.dataset_fail_preprocessing_job(uuid, uuid, text, text),
  public.dataset_fail_preprocessing_job(uuid, uuid, text, text),
  private.dataset_claim_next_export_job(uuid, integer),
  public.dataset_claim_next_export_job(uuid, integer),
  private.dataset_complete_export(uuid, uuid, text, text, bigint, integer, bigint, bigint),
  public.dataset_complete_export(uuid, uuid, text, text, bigint, integer, bigint, bigint),
  private.dataset_fail_export(uuid, uuid, text),
  public.dataset_fail_export(uuid, uuid, text),
  private.dataset_mark_raw_purge_pending(uuid),
  public.dataset_mark_raw_purge_pending(uuid),
  private.dataset_confirm_raw_purged(uuid, uuid),
  public.dataset_confirm_raw_purged(uuid, uuid),
  private.dataset_record_raw_purge_failure(uuid),
  public.dataset_record_raw_purge_failure(uuid)
to service_role;

-- 9. RLS & Storage policies.
alter table public.dataset_preprocessing_jobs enable row level security;
revoke all on public.dataset_preprocessing_jobs from public, anon, authenticated, service_role;
grant select on public.dataset_preprocessing_jobs to authenticated, service_role;

drop policy dataset_contributions_read on public.dataset_contributions;
create policy dataset_contributions_read on public.dataset_contributions for select to authenticated
  using (
    deleted_at is null and (
      user_id = (select auth.uid())
      or (select private.is_dataset_curator())
      or (select private.is_dataset_admin())
    )
  );

create policy dataset_preprocessing_jobs_read on public.dataset_preprocessing_jobs for select to authenticated
  using (
    (select private.is_dataset_admin())
    or (select private.is_dataset_curator())
    or exists (
      select 1 from public.dataset_contributions c
      where c.id = contribution_id and c.user_id = (select auth.uid()) and c.deleted_at is null
    )
  );

-- Update storage policies to block direct client access to preprocessed artifacts and purged raw videos.
drop policy dataset_storage_read on storage.objects;
create policy dataset_storage_read on storage.objects for select to authenticated using (
  (bucket_id = 'dataset-contribution-videos' and exists (
    select 1 from public.dataset_contributions c
    where c.video_object_path = name and c.video_bucket_id = bucket_id
      and c.deleted_at is null and c.raw_retention_state <> 'PURGED'
      and (c.user_id = (select auth.uid()) or (select private.is_dataset_curator()))
  )) or (bucket_id = 'dataset-export-archives' and private.dataset_can_download_export(name))
);

drop policy dataset_storage_read_gate on storage.objects;
create policy dataset_storage_read_gate on storage.objects as restrictive for select to authenticated using (
  bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts')
  or (bucket_id = 'dataset-contribution-videos' and exists (
    select 1 from public.dataset_contributions c
    where c.video_object_path = name and c.deleted_at is null and c.raw_retention_state <> 'PURGED'
      and (c.user_id = (select auth.uid()) or (select private.is_dataset_curator()))
  )) or (bucket_id = 'dataset-export-archives' and private.dataset_can_download_export(name))
);

drop policy dataset_storage_anon_gate on storage.objects;
create policy dataset_storage_anon_gate on storage.objects as restrictive for select to anon
  using (bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts'));

drop policy dataset_storage_insert_gate on storage.objects;
create policy dataset_storage_insert_gate on storage.objects as restrictive for insert to anon, authenticated
  with check (bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts'));

drop policy dataset_storage_update_gate on storage.objects;
create policy dataset_storage_update_gate on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts'))
  with check (bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts'));

drop policy dataset_storage_delete_gate on storage.objects;
create policy dataset_storage_delete_gate on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id not in ('dataset-contribution-videos', 'dataset-export-archives', 'dataset-preprocessed-artifacts'));

-- 10. Realtime publication for live Admin & Curator monitoring.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'dataset_preprocessing_jobs') then
      alter publication supabase_realtime add table public.dataset_preprocessing_jobs;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'dataset_exports') then
      alter publication supabase_realtime add table public.dataset_exports;
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
