-- Temporal events are separate from A-Z history. Deploy through the normal DB workflow.
begin;

create table public.word_model_versions (
  model_version text primary key check (length(model_version) between 1 and 100),
  artifact_hash text not null check (artifact_hash ~ '^[0-9a-f]{64}$'),
  labels jsonb not null check (jsonb_typeof(labels)='array' and jsonb_array_length(labels)=40),
  feature_version text not null,
  preprocess_hash text not null check (preprocess_hash ~ '^[0-9a-f]{64}$'),
  release_stage text not null check (release_stage in ('experimental','validated')),
  created_at timestamptz not null default now()
);
create table public.word_recognition_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  attempt_id uuid not null,
  model_version text not null references public.word_model_versions(model_version) on delete restrict,
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  result jsonb not null check (jsonb_typeof(result)='object'),
  created_at timestamptz not null default now(),
  unique (user_id,attempt_id), unique (id,user_id),
  check (result ? 'decision' and result ? 'model_version' and result ? 'attempt_id'),
  check (result->>'decision' is not null and result->>'decision' in ('RECOGNIZED','UNRECOGNIZED','INVALID_INPUT')),
  check (result->>'model_version' is not null and result->>'model_version'=model_version),
  check (result->>'attempt_id' is not null and result->>'attempt_id'=attempt_id::text),
  check ((result->>'decision'='RECOGNIZED' and result->>'label' is not null)
      or (result->>'decision'<>'RECOGNIZED' and result->>'label' is null))
);
create index word_events_owner_created on public.word_recognition_events(user_id,created_at desc,id desc);
alter table public.word_model_versions enable row level security;
alter table public.word_recognition_events enable row level security;
revoke all on public.word_model_versions, public.word_recognition_events from public,anon,authenticated,service_role;
grant select on public.word_model_versions, public.word_recognition_events to authenticated,service_role;
create policy word_models_read on public.word_model_versions for select to authenticated using (true);
create policy word_events_read_owner on public.word_recognition_events for select to authenticated using (user_id=auth.uid());

create function private.word_register_model(p_model jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  insert into public.word_model_versions(model_version,artifact_hash,labels,feature_version,preprocess_hash,release_stage)
  values(p_model->>'model_version',p_model->>'artifact_hash',p_model->'labels',
         p_model->>'feature_version',p_model->>'preprocess_hash',p_model->>'release_stage')
  on conflict(model_version) do nothing;
  if not exists(select 1 from public.word_model_versions
                where model_version=p_model->>'model_version' and artifact_hash=p_model->>'artifact_hash') then
    raise exception using errcode='23514',message='Model version already identifies a different artifact';
  end if;
end;
$$;
create function public.word_register_model(p_model jsonb)
returns void language sql security invoker set search_path='' as $$
  select private.word_register_model(p_model);
$$;

create function private.word_record_event(p_user_id uuid,p_attempt_id uuid,p_payload_hash text,p_model_version text,p_result jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stored public.word_recognition_events; inserted boolean;
begin
  if p_result->>'decision'='RECOGNIZED' and not exists(
    select 1 from public.word_model_versions where model_version=p_model_version
      and labels->>((p_result->>'class_index')::integer)=p_result->>'label') then
    raise exception using errcode='23514',message='Prediction label does not belong to model';
  end if;
  insert into public.word_recognition_events(user_id,attempt_id,model_version,payload_hash,result)
  values(p_user_id,p_attempt_id,p_model_version,p_payload_hash,p_result)
  on conflict(user_id,attempt_id) do nothing returning * into stored;
  inserted := found;
  if not inserted then
    select * into strict stored from public.word_recognition_events where user_id=p_user_id and attempt_id=p_attempt_id;
    if stored.payload_hash<>p_payload_hash or stored.model_version<>p_model_version then
      raise exception using errcode='23514',message='Attempt payload changed';
    end if;
  end if;
  return jsonb_build_object('event',to_jsonb(stored),'replayed',not inserted);
end;
$$;
create function public.word_record_event(p_user_id uuid,p_attempt_id uuid,p_payload_hash text,p_model_version text,p_result jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.word_record_event(p_user_id,p_attempt_id,p_payload_hash,p_model_version,p_result);
$$;

revoke all on function public.word_register_model(jsonb),private.word_register_model(jsonb),
  public.word_record_event(uuid,uuid,text,text,jsonb),private.word_record_event(uuid,uuid,text,text,jsonb)
  from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function public.word_register_model(jsonb),private.word_register_model(jsonb),
  public.word_record_event(uuid,uuid,text,text,jsonb),private.word_record_event(uuid,uuid,text,text,jsonb) to service_role;

-- Historical context is not certified. New non-NULL references must be owned.
alter table public.dataset_contributions add constraint dataset_recognition_event_owner
  foreign key(recognition_event_id,user_id) references public.word_recognition_events(id,user_id)
  on delete restrict not valid;
comment on column public.dataset_contributions.recognition_event_id is
  'Optional owned temporal word event; new non-NULL references require the same user_id. NULL supports standalone contribution.';
notify pgrst,'reload schema';
commit;
