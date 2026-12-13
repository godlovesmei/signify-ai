-- Passive dataset condition/quality assessment columns, consent policy v2,
-- and preprocessing/export manifest v2 metadata propagation.
begin;

-- 1. Lean queryable assessment columns directly on dataset_contributions (nullable for legacy rows).
alter table public.dataset_contributions
  add column assessment_schema_version text
    check (assessment_schema_version is null or nullif(btrim(assessment_schema_version), '') is not null),
  add column frame_count integer
    check (frame_count is null or frame_count > 0),
  add column frame_orientation text
    check (frame_orientation is null or frame_orientation in ('landscape', 'portrait', 'square')),
  add column server_media_metrics jsonb
    check (server_media_metrics is null or (
      jsonb_typeof(server_media_metrics) = 'object'
      and octet_length(server_media_metrics::text) <= 4096
    )),
  add column client_assessment_status text
    check (client_assessment_status is null or client_assessment_status in ('measured', 'partial', 'unavailable')),
  add column distance_bucket text
    check (distance_bucket is null or distance_bucket in ('close', 'medium', 'far')),
  add column lighting_bucket text
    check (lighting_bucket is null or lighting_bucket in ('normal', 'low_light', 'bright_overexposed', 'backlit', 'uneven_side_lit')),
  add column orientation_bucket text
    check (orientation_bucket is null or orientation_bucket in ('front', 'slight_left', 'slight_right', 'turned_left', 'turned_right')),
  add column background_bucket text
    check (background_bucket is null or background_bucket in ('plain', 'moderate', 'cluttered')),
  add column device_category text
    check (device_category is null or device_category in ('mobile', 'tablet', 'desktop')),
  add column quality_tier text
    check (quality_tier is null or quality_tier in ('high', 'acceptable', 'challenging_usable', 'needs_review')),
  add column hand_visibility_ratio numeric(4,3)
    check (hand_visibility_ratio is null or (hand_visibility_ratio >= 0 and hand_visibility_ratio <= 1)),
  add column shoulder_visibility_ratio numeric(4,3)
    check (shoulder_visibility_ratio is null or (shoulder_visibility_ratio >= 0 and shoulder_visibility_ratio <= 1)),
  add column client_assessment_metrics jsonb
    check (client_assessment_metrics is null or (
      jsonb_typeof(client_assessment_metrics) = 'object'
      and octet_length(client_assessment_metrics::text) <= 4096
    )),
  add constraint dataset_contributions_unavailable_no_quality_tier check (
    client_assessment_status is distinct from 'unavailable' or quality_tier is null
  );

create index dataset_contributions_diversity_idx
  on public.dataset_contributions (
    final_label_id, distance_bucket, lighting_bucket, orientation_bucket, background_bucket, quality_tier
  )
  where deleted_at is null and status = 'APPROVED';

-- 2. Activate dataset-video-v2 / dataset-consent-v2 disclosing passive client condition analysis
--    and server-side technical media inspection (preserves historical v1 policy rows).
create or replace function private.dataset_activate_approved_policy(p_created_by uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare policy_id uuid;
begin
  if not exists (select 1 from public.profiles where user_id = p_created_by and role = 'curator') then
    raise exception 'Policy approval requires a curator profile' using errcode = '42501';
  end if;
  update public.dataset_video_policies set is_active = false where is_active;
  insert into public.dataset_video_policies (
    version, min_duration_ms, max_duration_ms, min_short_side_px, max_long_side_px,
    min_size_bytes, max_size_bytes, allowed_mime_types, is_active, created_by, approved_at,
    recommended_duration_ms, countdown_seconds, recording_width, recording_height, recording_fps,
    recording_video_bits_per_second, review_target_days, consent_version, consent_text
  ) values (
    'dataset-video-v2', 3000, 7000, 360, 1920, 524288, 20971520,
    array['video/webm', 'video/mp4'], true, p_created_by, now(),
    5000, 3, 1280, 720, 30, 2500000, 7, 'dataset-consent-v2',
    $consent$Saya menyetujui penggunaan rekaman video yang saya kontribusikan untuk keperluan penelitian dan pengembangan Signify AI. Saya memahami bahwa rekaman akan melalui pemeriksaan teknis server (durasi, resolusi, FPS, kestabilan frame, dan bitrate), analisis kondisi perekaman otomatis secara lokal di browser (jarak framing, pencahayaan, orientasi tubuh kasar, kompleksitas latar belakang, serta visibilitas tangan dan bahu tanpa menyimpan data biometrik identitas), peninjauan oleh kurator BISINDO, serta proses preprocessing apabila disetujui.
Video asli disimpan secara privat dan dapat dihapus setelah hasil preprocessing dan ekspor dataset terverifikasi. Hasil pengolahan berupa rangkaian gambar dan metadata terstruktur non-biometrik dapat disimpan serta digunakan untuk pengembangan dan evaluasi model pengenalan BISINDO dengan akses terbatas kepada pihak yang berwenang.
Saya memberikan persetujuan ini secara sukarela.$consent$
  ) on conflict (version) do update set
    is_active = true,
    consent_version = excluded.consent_version,
    consent_text = excluded.consent_text
  returning id into policy_id;
  return policy_id;
end;
$$;

do $$
declare creator uuid;
begin
  select user_id into creator from public.profiles where role = 'curator' order by created_at, user_id limit 1;
  if creator is not null then perform private.dataset_activate_approved_policy(creator); end if;
end;
$$;

-- 3. Propagate assessment metadata into claimed preprocessing jobs (for frames.json).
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
    'recording_session_id', c.recording_session_id,
    'assessment_schema_version', c.assessment_schema_version,
    'frame_count', c.frame_count,
    'frame_orientation', c.frame_orientation,
    'server_media_metrics', c.server_media_metrics,
    'client_assessment_status', c.client_assessment_status,
    'distance_bucket', c.distance_bucket,
    'lighting_bucket', c.lighting_bucket,
    'orientation_bucket', c.orientation_bucket,
    'background_bucket', c.background_bucket,
    'device_category', c.device_category,
    'quality_tier', c.quality_tier,
    'hand_visibility_ratio', c.hand_visibility_ratio,
    'shoulder_visibility_ratio', c.shoulder_visibility_ratio,
    'client_assessment_metrics', c.client_assessment_metrics,
    'final_label_id', c.final_label_id,
    'final_label_code', l.code,
    'final_label_display_name', l.display_name
  );
end;
$$;

-- 4. Snapshot assessment metadata into dataset_export_items for manifest.csv (bisindo.frames.v2).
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
    'integrity_verified_at', j.integrity_verified_at,
    'assessment_schema_version', c.assessment_schema_version,
    'source_frame_count', c.frame_count,
    'frame_orientation', c.frame_orientation,
    'frame_drop_ratio', c.server_media_metrics -> 'frame_drop_ratio',
    'pts_jitter_ms', c.server_media_metrics -> 'pts_jitter_ms',
    'bitrate_kbps', c.server_media_metrics -> 'bitrate_kbps',
    'client_assessment_status', c.client_assessment_status,
    'distance_bucket', c.distance_bucket,
    'lighting_bucket', c.lighting_bucket,
    'orientation_bucket', c.orientation_bucket,
    'background_bucket', c.background_bucket,
    'device_category', c.device_category,
    'quality_tier', c.quality_tier,
    'hand_visibility_ratio', c.hand_visibility_ratio,
    'shoulder_visibility_ratio', c.shoulder_visibility_ratio
  );
  return new;
end;
$$;

-- 5. Default new exports to manifest_version = bisindo.frames.v2.
create or replace function private.dataset_create_export(
  p_contribution_ids uuid[],
  p_purge_raw_on_verify boolean default true,
  p_manifest_version text default 'bisindo.frames.v2'
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_export_id uuid := gen_random_uuid();
  v_ids uuid[];
  v_cid uuid;
  v_count integer;
begin
  if not private.is_dataset_curator() then
    raise exception 'Curator required' using errcode = '42501';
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
  values (v_export_id, auth.uid(), 'QUEUED', coalesce(nullif(btrim(p_manifest_version), ''), 'bisindo.frames.v2'),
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

create or replace function public.dataset_create_export(
  p_contribution_ids uuid[],
  p_purge_raw_on_verify boolean default true,
  p_manifest_version text default 'bisindo.frames.v2'
)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.dataset_create_export(p_contribution_ids, p_purge_raw_on_verify, p_manifest_version); $$;

notify pgrst, 'reload schema';
commit;
