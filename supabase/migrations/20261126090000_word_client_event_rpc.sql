-- Owner-bound RPC for client-side ONNX word recognition event persistence + temporal-v2 registry seed.
-- Preserves existing service_role-only word_record_event and all Bunga dataset contribution contracts.
begin;

insert into public.word_model_versions(
  model_version,
  artifact_hash,
  labels,
  feature_version,
  preprocess_hash,
  release_stage
)
values (
  'temporal-v2',
  '54264117d37e33b5eaa2b478e5fc278898bb8abbe5a2cdcac6eaf674bc3d07a1',
  '[
    "Apa","Apa Kabar","Bagaimana","Baik","Belajar","Berapa","Berdiri","Bingung",
    "Dia","Dimana","Duduk","Halo","Kalian","Kami","Kamu","Kapan","Kemana",
    "Kita","Makan","Mandi","Marah","Melihat","Membaca","Menulis","Mereka",
    "Minum","Pendek","Ramah","Sabar","Saya","Sedih","Selamat Malam",
    "Selamat Pagi","Selamat Siang","Selamat Sore","Senang","Siapa","Terima Kasih",
    "Tidur","Tinggi"
  ]'::jsonb,
  'bisindo.xy49.v2',
  '77a0dd5e7fae81050e9720b5dfa5fa4eec5ffd8fcbd086453550c6e476a36538',
  'experimental'
)
on conflict (model_version) do nothing;

create or replace function private.word_record_client_event(
  p_attempt_id uuid,
  p_payload_hash text,
  p_model_version text,
  p_result jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_decision text;
  v_class_index integer;
  v_recent_count integer;
  stored public.word_recognition_events;
  inserted boolean;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;

  if p_attempt_id is null or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '23514', message = 'Invalid attempt or payload hash';
  end if;

  if p_result is null or jsonb_typeof(p_result) <> 'object' then
    raise exception using errcode = '23514', message = 'Result payload must be a JSON object';
  end if;

  v_decision := p_result ->> 'decision';
  if v_decision is null or v_decision not in ('RECOGNIZED', 'UNRECOGNIZED', 'INVALID_INPUT') then
    raise exception using errcode = '23514', message = 'Invalid recognition decision';
  end if;

  if (p_result ->> 'model_version') is distinct from p_model_version
     or (p_result ->> 'attempt_id') is distinct from p_attempt_id::text then
    raise exception using errcode = '23514', message = 'Result metadata does not match RPC arguments';
  end if;

  if not exists (
    select 1 from public.word_model_versions where model_version = p_model_version
  ) then
    raise exception using errcode = '23514', message = 'Unknown word model version';
  end if;

  if v_decision = 'RECOGNIZED' then
    begin
      v_class_index := (p_result ->> 'class_index')::integer;
    exception when others then
      raise exception using errcode = '23514', message = 'Invalid class index';
    end;
    if v_class_index is null or not exists (
      select 1
      from public.word_model_versions
      where model_version = p_model_version
        and labels ->> v_class_index = p_result ->> 'label'
    ) then
      raise exception using errcode = '23514', message = 'Prediction label does not belong to model';
    end if;
  end if;

  -- Check for idempotent replay before enforcing new-event rate limit.
  select *
  into stored
  from public.word_recognition_events
  where user_id = v_user_id and attempt_id = p_attempt_id;

  if found then
    if stored.payload_hash <> p_payload_hash or stored.model_version <> p_model_version then
      raise exception using errcode = '23514', message = 'Attempt payload changed';
    end if;
    return jsonb_build_object('event', to_jsonb(stored), 'replayed', true);
  end if;

  select count(*)::integer
  into v_recent_count
  from public.word_recognition_events
  where user_id = v_user_id
    and created_at >= now() - interval '1 minute';

  if v_recent_count >= 60 then
    raise exception using errcode = 'P0001', message = 'Word recognition rate limit exceeded';
  end if;

  insert into public.word_recognition_events(user_id, attempt_id, model_version, payload_hash, result)
  values (v_user_id, p_attempt_id, p_model_version, p_payload_hash, p_result)
  on conflict (user_id, attempt_id) do nothing
  returning * into stored;

  inserted := found;
  if not inserted then
    select * into strict stored
    from public.word_recognition_events
    where user_id = v_user_id and attempt_id = p_attempt_id;
    if stored.payload_hash <> p_payload_hash or stored.model_version <> p_model_version then
      raise exception using errcode = '23514', message = 'Attempt payload changed';
    end if;
  end if;

  return jsonb_build_object('event', to_jsonb(stored), 'replayed', not inserted);
end;
$$;

create or replace function public.word_record_client_event(
  p_attempt_id uuid,
  p_payload_hash text,
  p_model_version text,
  p_result jsonb
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.word_record_client_event(
    p_attempt_id,
    p_payload_hash,
    p_model_version,
    p_result
  );
$$;

revoke all on function private.word_record_client_event(uuid, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.word_record_client_event(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function private.word_record_client_event(uuid, text, text, jsonb) to authenticated, service_role;
grant execute on function public.word_record_client_event(uuid, text, text, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
