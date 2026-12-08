-- Two roles only. Role assignment remains a database operator action.
begin;
update public.profiles set role = 'curator' where role = 'admin';
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('user', 'curator'));

create or replace function private.dataset_access_info()
returns jsonb language sql stable security definer set search_path = ''
as $$ select jsonb_build_object(
  'is_curator', private.is_dataset_curator(),
  'review_available', exists(select 1 from public.profiles where role = 'curator')); $$;

drop policy dataset_contributions_read on public.dataset_contributions;
create policy dataset_contributions_read on public.dataset_contributions for select to authenticated
  using (deleted_at is null and (user_id = (select auth.uid()) or (select private.is_dataset_curator())));
drop policy dataset_preprocessing_jobs_read on public.dataset_preprocessing_jobs;
create policy dataset_preprocessing_jobs_read on public.dataset_preprocessing_jobs for select to authenticated
  using ((select private.is_dataset_curator()) or exists (
    select 1 from public.dataset_contributions c where c.id = contribution_id
      and c.user_id = (select auth.uid()) and c.deleted_at is null));
drop policy dataset_exports_read on public.dataset_exports;
create policy dataset_exports_read on public.dataset_exports for select to authenticated
  using ((select private.is_dataset_curator()));
-- Model publishing remains an operator action; dataset curators do not gain it.
drop policy if exists model_versions_admin_write on public.model_versions;

create or replace function private.dataset_check_export_requester()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where user_id = new.requested_by and role = 'curator') then
    raise exception 'Export requester must be an curator' using errcode = '42501';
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

create or replace function private.dataset_can_download_export(p_object_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_dataset_curator() and exists (
    select 1 from public.dataset_exports e
    where e.archive_object_path = p_object_path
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

create or replace function private.dataset_retry_preprocessing(p_contribution_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  c public.dataset_contributions%rowtype;
  j public.dataset_preprocessing_jobs%rowtype;
begin
  if not private.is_dataset_curator() then
    raise exception 'Curator required' using errcode = '42501';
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

-- Retire the already-disabled role-management APIs. Curators cannot promote accounts.
drop function public.dataset_list_curators();
drop function public.dataset_grant_curator(text, text);
drop function public.dataset_revoke_curator(uuid, timestamptz);
drop function private.dataset_list_curators();
drop function private.dataset_grant_curator(text, text);
drop function private.dataset_revoke_curator(uuid, timestamptz);
drop function private.is_dataset_admin();
revoke insert, update on public.profiles from public, anon, authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;
notify pgrst, 'reload schema';
commit;
