-- Allow contributors to edit their proposed label while status is PENDING (optimistic revision lock),
-- and guard curator re-approval against contributions whose raw video has already been purged.
begin;

create or replace function private.dataset_update_proposed_label(
  p_contribution_id uuid,
  p_expected_revision integer,
  p_proposed_label_id uuid default null,
  p_proposed_label_text text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.dataset_contributions%rowtype;
  v_text text := nullif(btrim(p_proposed_label_text), '');
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if (p_proposed_label_id is not null) = (v_text is not null) then
    raise exception 'Provide either an active catalog label or a proposed word' using errcode = '22023';
  end if;
  if v_text is not null and length(v_text) > 160 then
    raise exception 'Proposed word exceeds maximum length' using errcode = '22023';
  end if;
  if p_proposed_label_id is not null and not exists (
    select 1 from public.dataset_labels where id = p_proposed_label_id and is_active
  ) then
    raise exception 'Active catalog label not found' using errcode = '22023';
  end if;

  select * into c
  from public.dataset_contributions
  where id = p_contribution_id and user_id = auth.uid() and deleted_at is null
  for update;
  if not found then
    raise exception 'Owned active contribution not found' using errcode = '42501';
  end if;
  if c.status <> 'PENDING' then
    raise exception 'Only PENDING contributions can update their proposed label' using errcode = '23514';
  end if;
  if c.revision is distinct from p_expected_revision then
    raise exception 'Contribution revision changed' using errcode = '40001';
  end if;

  update public.dataset_contributions set
    proposed_label_id = p_proposed_label_id,
    proposed_label_text = v_text,
    revision = c.revision + 1,
    updated_at = now()
  where id = c.id;

  return jsonb_build_object(
    'id', c.id,
    'proposed_label_id', p_proposed_label_id,
    'proposed_label_text', v_text,
    'status', c.status,
    'revision', c.revision + 1
  );
end;
$$;

create or replace function public.dataset_update_proposed_label(
  p_contribution_id uuid,
  p_expected_revision integer,
  p_proposed_label_id uuid default null,
  p_proposed_label_text text default null
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.dataset_update_proposed_label(
    p_contribution_id, p_expected_revision, p_proposed_label_id, p_proposed_label_text
  );
$$;

revoke all on function
  private.dataset_update_proposed_label(uuid, integer, uuid, text),
  public.dataset_update_proposed_label(uuid, integer, uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  private.dataset_update_proposed_label(uuid, integer, uuid, text),
  public.dataset_update_proposed_label(uuid, integer, uuid, text)
to authenticated;

-- Guard curator re-approval so a contribution whose raw video was already purged cannot be
-- reset to a permanently unclaimable QUEUED preprocessing job.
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
  if p_decision = 'APPROVED' and c.raw_retention_state <> 'RETAINED' then
    raise exception 'Cannot re-approve contribution after raw video purge' using errcode = '23514';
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

notify pgrst, 'reload schema';
commit;
