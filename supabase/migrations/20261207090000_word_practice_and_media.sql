-- =============================================================================
-- Signify AI - 40-Word Temporal Practice Progress & Reference Video Media
-- =============================================================================
-- Adds:
--   1. public.word_practice_attempts + hardened owner-bound RPCs in private/public
--   2. Read-only public Supabase Storage bucket 'word-reference-videos'
--   3. public.word_reference_media audit metadata catalog
-- Preserves existing A-Z practice_attempts, word_recognition_events, and private
-- dataset contribution buckets/policies without alteration.

begin;

-- ---------------------------------------------------------------------------
-- Table: word_practice_attempts
-- ---------------------------------------------------------------------------
create table public.word_practice_attempts (
  id              uuid           primary key default gen_random_uuid(),
  user_id         uuid           not null references public.profiles(user_id) on delete cascade,
  word_label      text           not null check (length(btrim(word_label)) between 1 and 80),
  model_version   text           not null default 'temporal-v2'
                                 references public.word_model_versions(model_version) on delete restrict,
  is_correct      boolean        not null,
  outcome         text           not null
                                 check (outcome in ('matched', 'mismatched', 'unrecognized', 'skipped')),
  predicted_label text           check (predicted_label is null or length(btrim(predicted_label)) between 1 and 80),
  confidence      numeric(5, 4)  check (confidence is null or (confidence >= 0 and confidence <= 1)),
  source          text           not null default 'practice_page'
                                 check (source in ('practice_page', 'reference_shortcut', 'vocab_shortcut')),
  attempted_at    timestamptz    not null default timezone('utc', now()),
  created_at      timestamptz    not null default timezone('utc', now()),
  check (
    (is_correct = true and outcome = 'matched')
    or (is_correct = false and outcome in ('mismatched', 'unrecognized', 'skipped'))
  )
);

create index idx_word_practice_user_model_attempted
  on public.word_practice_attempts (user_id, model_version, attempted_at desc, id desc);

create index idx_word_practice_user_model_label
  on public.word_practice_attempts (user_id, model_version, word_label);

create index idx_word_practice_user_created
  on public.word_practice_attempts (user_id, created_at desc);

alter table public.word_practice_attempts enable row level security;

revoke all on public.word_practice_attempts from public, anon, authenticated, service_role;
grant select on public.word_practice_attempts to authenticated, service_role;

create policy word_practice_select_own on public.word_practice_attempts
  for select to authenticated
  using ((select auth.uid()) is not null and user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Word Practice RPCs (SECURITY INVOKER public wrappers + private DEFINER writes)
-- ---------------------------------------------------------------------------
create or replace function public.get_word_practice_stats(
  p_model_version text default 'temporal-v2'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_model_version text := btrim(coalesce(p_model_version, ''));
  v_total integer := 0;
  v_correct integer := 0;
  v_current_streak integer := 0;
  v_best_streak integer := 0;
  v_last_played_at timestamptz;
  v_by_word jsonb := '{}'::jsonb;
  v_attempt record;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if v_model_version = '' or not exists (
    select 1 from public.word_model_versions mv where mv.model_version = v_model_version
  ) then
    raise exception 'Unknown word model version' using errcode = '22023';
  end if;

  select
    count(*)::integer,
    count(*) filter (where wpa.is_correct)::integer,
    max(wpa.attempted_at)
  into v_total, v_correct, v_last_played_at
  from public.word_practice_attempts wpa
  where wpa.user_id = v_user_id
    and wpa.model_version = v_model_version;

  for v_attempt in
    select wpa.is_correct
    from public.word_practice_attempts wpa
    where wpa.user_id = v_user_id
      and wpa.model_version = v_model_version
    order by wpa.attempted_at, wpa.created_at, wpa.id
  loop
    if v_attempt.is_correct then
      v_current_streak := v_current_streak + 1;
      v_best_streak := greatest(v_best_streak, v_current_streak);
    else
      v_current_streak := 0;
    end if;
  end loop;

  select coalesce(
    jsonb_object_agg(
      lbl.word_label,
      jsonb_build_object(
        'attempts', coalesce(stats.attempts, 0),
        'correct', coalesce(stats.correct, 0)
      )
      order by lbl.word_label
    ),
    '{}'::jsonb
  )
  into v_by_word
  from (
    select elem.value as word_label
    from public.word_model_versions mv,
         jsonb_array_elements_text(mv.labels) as elem(value)
    where mv.model_version = v_model_version
  ) lbl
  left join (
    select
      wpa.word_label,
      count(*)::integer as attempts,
      count(*) filter (where wpa.is_correct)::integer as correct
    from public.word_practice_attempts wpa
    where wpa.user_id = v_user_id
      and wpa.model_version = v_model_version
    group by wpa.word_label
  ) stats on stats.word_label = lbl.word_label;

  return jsonb_build_object(
    'totalAttempts', v_total,
    'correctAttempts', v_correct,
    'currentStreak', v_current_streak,
    'bestStreak', v_best_streak,
    'lastPlayedAt', v_last_played_at,
    'byWord', v_by_word
  );
end;
$$;

create or replace function private.record_word_practice_attempt(
  p_expected_user_id uuid,
  p_attempt_id uuid,
  p_word_label text,
  p_is_correct boolean,
  p_outcome text default null,
  p_predicted_label text default null,
  p_confidence numeric default null,
  p_model_version text default 'temporal-v2',
  p_attempted_at timestamptz default timezone('utc', now()),
  p_source text default 'practice_page'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_model_version text := btrim(coalesce(p_model_version, ''));
  v_word_label text := btrim(coalesce(p_word_label, ''));
  v_predicted_label text := nullif(btrim(coalesce(p_predicted_label, '')), '');
  v_outcome text := coalesce(nullif(btrim(coalesce(p_outcome, '')), ''), case when p_is_correct then 'matched' else 'skipped' end);
  v_source text := btrim(coalesce(p_source, 'practice_page'));
  v_attempted_at timestamptz := coalesce(p_attempted_at, timezone('utc', now()));
  v_existing_user uuid;
  v_recent_count integer;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if v_user_id is distinct from p_expected_user_id then
    raise exception 'Authenticated user changed before write execution' using errcode = '42501';
  end if;

  if p_attempt_id is null or p_is_correct is null then
    raise exception 'Attempt ID and correctness are required' using errcode = '22023';
  end if;

  if v_model_version = '' or not exists (
    select 1 from public.word_model_versions mv where mv.model_version = v_model_version
  ) then
    raise exception 'Unknown word model version' using errcode = '22023';
  end if;

  if v_word_label = '' or not exists (
    select 1
    from public.word_model_versions mv,
         jsonb_array_elements_text(mv.labels) as elem(value)
    where mv.model_version = v_model_version
      and elem.value = v_word_label
  ) then
    raise exception 'Invalid word label for model version' using errcode = '22023';
  end if;

  if v_predicted_label is not null and not exists (
    select 1
    from public.word_model_versions mv,
         jsonb_array_elements_text(mv.labels) as elem(value)
    where mv.model_version = v_model_version
      and elem.value = v_predicted_label
  ) then
    raise exception 'Invalid predicted word label for model version' using errcode = '22023';
  end if;

  if v_outcome not in ('matched', 'mismatched', 'unrecognized', 'skipped') then
    raise exception 'Invalid practice outcome' using errcode = '22023';
  end if;

  if (p_is_correct = true and v_outcome <> 'matched')
     or (p_is_correct = false and v_outcome = 'matched') then
    raise exception 'Practice outcome does not match correctness flag' using errcode = '22023';
  end if;

  if p_confidence is not null and (p_confidence < 0 or p_confidence > 1) then
    raise exception 'Confidence must be between 0 and 1' using errcode = '22023';
  end if;

  if v_source not in ('practice_page', 'reference_shortcut', 'vocab_shortcut') then
    raise exception 'Invalid practice source' using errcode = '22023';
  end if;

  -- Check idempotent replay before enforcing rate limit.
  select wpa.user_id
  into v_existing_user
  from public.word_practice_attempts wpa
  where wpa.id = p_attempt_id;

  if found then
    if v_existing_user is distinct from v_user_id then
      raise exception 'Attempt ID belongs to another user' using errcode = '42501';
    end if;
    return public.get_word_practice_stats(v_model_version);
  end if;

  select count(*)::integer
  into v_recent_count
  from public.word_practice_attempts wpa
  where wpa.user_id = v_user_id
    and wpa.created_at >= timezone('utc', now()) - interval '1 minute';

  if v_recent_count >= 120 then
    raise exception 'Word practice rate limit exceeded' using errcode = 'P0001';
  end if;

  insert into public.word_practice_attempts (
    id,
    user_id,
    word_label,
    model_version,
    is_correct,
    outcome,
    predicted_label,
    confidence,
    source,
    attempted_at
  )
  values (
    p_attempt_id,
    v_user_id,
    v_word_label,
    v_model_version,
    p_is_correct,
    v_outcome,
    v_predicted_label,
    p_confidence,
    v_source,
    v_attempted_at
  )
  on conflict (id) do nothing;

  select wpa.user_id
  into v_existing_user
  from public.word_practice_attempts wpa
  where wpa.id = p_attempt_id;

  if v_existing_user is distinct from v_user_id then
    raise exception 'Attempt ID belongs to another user' using errcode = '42501';
  end if;

  return public.get_word_practice_stats(v_model_version);
end;
$$;

create or replace function public.record_word_practice_attempt(
  p_expected_user_id uuid,
  p_attempt_id uuid,
  p_word_label text,
  p_is_correct boolean,
  p_outcome text default null,
  p_predicted_label text default null,
  p_confidence numeric default null,
  p_model_version text default 'temporal-v2',
  p_attempted_at timestamptz default timezone('utc', now()),
  p_source text default 'practice_page'
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.record_word_practice_attempt(
    p_expected_user_id,
    p_attempt_id,
    p_word_label,
    p_is_correct,
    p_outcome,
    p_predicted_label,
    p_confidence,
    p_model_version,
    p_attempted_at,
    p_source
  );
$$;

create or replace function private.reset_word_practice_stats(
  p_expected_user_id uuid,
  p_model_version text default 'temporal-v2'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_model_version text := btrim(coalesce(p_model_version, ''));
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if v_user_id is distinct from p_expected_user_id then
    raise exception 'Authenticated user changed before write execution' using errcode = '42501';
  end if;

  if v_model_version = '' or not exists (
    select 1 from public.word_model_versions mv where mv.model_version = v_model_version
  ) then
    raise exception 'Unknown word model version' using errcode = '22023';
  end if;

  delete from public.word_practice_attempts
  where user_id = v_user_id
    and model_version = v_model_version;

  return public.get_word_practice_stats(v_model_version);
end;
$$;

create or replace function public.reset_word_practice_stats(
  p_expected_user_id uuid,
  p_model_version text default 'temporal-v2'
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.reset_word_practice_stats(p_expected_user_id, p_model_version);
$$;

revoke all on function public.get_word_practice_stats(text)
  from public, anon, authenticated;
revoke all on function private.record_word_practice_attempt(uuid, uuid, text, boolean, text, text, numeric, text, timestamptz, text)
  from public, anon, authenticated;
revoke all on function public.record_word_practice_attempt(uuid, uuid, text, boolean, text, text, numeric, text, timestamptz, text)
  from public, anon, authenticated;
revoke all on function private.reset_word_practice_stats(uuid, text)
  from public, anon, authenticated;
revoke all on function public.reset_word_practice_stats(uuid, text)
  from public, anon, authenticated;

grant execute on function public.get_word_practice_stats(text)
  to authenticated;
grant execute on function private.record_word_practice_attempt(uuid, uuid, text, boolean, text, text, numeric, text, timestamptz, text)
  to authenticated;
grant execute on function public.record_word_practice_attempt(uuid, uuid, text, boolean, text, text, numeric, text, timestamptz, text)
  to authenticated;
grant execute on function private.reset_word_practice_stats(uuid, text)
  to authenticated;
grant execute on function public.reset_word_practice_stats(uuid, text)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Reference Video Bucket (public read-only, service_role write-only)
-- ---------------------------------------------------------------------------
-- Keep INSERT limited to (id, name, public) for compatibility with isolated SQL harnesses.
insert into storage.buckets (id, name, public)
values ('word-reference-videos', 'word-reference-videos', true)
on conflict (id) do nothing;

do $$
begin
  if exists (
    select 1
    from storage.buckets
    where id = 'word-reference-videos'
      and not public
  ) then
    raise exception 'word-reference-videos bucket conflicts with an existing private bucket';
  end if;
end;
$$;

create policy word_ref_storage_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'word-reference-videos');

create policy word_ref_storage_insert_gate on storage.objects as restrictive
  for insert to anon, authenticated
  with check (bucket_id <> 'word-reference-videos');

create policy word_ref_storage_update_gate on storage.objects as restrictive
  for update to anon, authenticated
  using (bucket_id <> 'word-reference-videos')
  with check (bucket_id <> 'word-reference-videos');

create policy word_ref_storage_delete_gate on storage.objects as restrictive
  for delete to anon, authenticated
  using (bucket_id <> 'word-reference-videos');

-- ---------------------------------------------------------------------------
-- Table: word_reference_media (curated open-source dataset audit metadata)
-- ---------------------------------------------------------------------------
create table public.word_reference_media (
  model_version   text          not null default 'temporal-v2'
                                references public.word_model_versions(model_version) on delete restrict,
  word_label      text          not null check (length(btrim(word_label)) between 1 and 80),
  slug            text          not null check (slug ~ '^[a-z0-9-]+$'),
  bucket_id       text          not null default 'word-reference-videos'
                                check (bucket_id = 'word-reference-videos'),
  object_path     text          not null unique check (object_path ~ '^[a-z0-9._-]+/[a-z0-9-]+\.mp4$'),
  source_file     text          not null check (length(btrim(source_file)) between 1 and 200),
  sha256          text          not null check (sha256 ~ '^[0-9a-f]{64}$'),
  duration_ms     integer       not null check (duration_ms > 0),
  width           integer       not null check (width > 0),
  height          integer       not null check (height > 0),
  size_bytes      integer       not null check (size_bytes > 0),
  eval_split      text          check (eval_split is null or eval_split in ('test', 'validation', 'inventory')),
  eval_confidence numeric(6, 5) check (eval_confidence is null or (eval_confidence >= 0 and eval_confidence <= 1)),
  created_at      timestamptz   not null default timezone('utc', now()),
  updated_at      timestamptz   not null default timezone('utc', now()),
  primary key (model_version, word_label),
  unique (model_version, slug)
);

alter table public.word_reference_media enable row level security;

revoke all on public.word_reference_media from public, anon, authenticated, service_role;
grant select on public.word_reference_media to authenticated, service_role;
grant insert, update, delete on public.word_reference_media to service_role;

create policy word_reference_media_read on public.word_reference_media
  for select to authenticated
  using (true);

comment on table public.word_reference_media is
  'Audit metadata for curated open-source BISINDO 40-word reference video clips hosted in storage bucket word-reference-videos.';

notify pgrst, 'reload schema';
commit;
