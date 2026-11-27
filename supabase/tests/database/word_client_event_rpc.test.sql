begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
('b1000000-0000-4000-8000-000000000001', 'word-client-owner@example.test', '{}'),
('b1000000-0000-4000-8000-000000000002', 'word-client-other@example.test', '{}');

-- Security invariants: existing privileges remain intact and new RPC is strictly authenticated-only.
select ok(
  not has_table_privilege('authenticated', 'public.word_recognition_events', 'INSERT'),
  'Authenticated browser still cannot INSERT directly into word_recognition_events'
);
select ok(
  not has_function_privilege('authenticated', 'public.word_record_event(uuid,uuid,text,text,jsonb)', 'EXECUTE'),
  'Authenticated browser still cannot call service-role word_record_event'
);
select ok(
  not has_function_privilege('anon', 'public.word_record_client_event(uuid,text,text,jsonb)', 'EXECUTE'),
  'Anonymous caller cannot call word_record_client_event'
);
select ok(
  has_function_privilege('authenticated', 'public.word_record_client_event(uuid,text,text,jsonb)', 'EXECUTE'),
  'Authenticated caller can invoke owner-bound word_record_client_event'
);

-- Seeded temporal-v2 model version exists in registry.
select ok(
  exists(select 1 from public.word_model_versions where model_version = 'temporal-v2'),
  'temporal-v2 model version is registered in word_model_versions'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- First call records an event owned by auth.uid()
select is(
  (public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000001',
    repeat('a', 64),
    'temporal-v2',
    jsonb_build_object(
      'attempt_id', 'b2000000-0000-4000-8000-000000000001',
      'model_version', 'temporal-v2',
      'decision', 'RECOGNIZED',
      'label', 'Apa',
      'class_index', 0,
      'confidence', 0.94,
      'margin', 0.88
    )
  ) ->> 'replayed'),
  'false',
  'First client ONNX recognition creates one event owned by auth.uid()'
);

-- Identical retry is idempotent
select is(
  (public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000001',
    repeat('a', 64),
    'temporal-v2',
    jsonb_build_object(
      'attempt_id', 'b2000000-0000-4000-8000-000000000001',
      'model_version', 'temporal-v2',
      'decision', 'RECOGNIZED',
      'label', 'Apa',
      'class_index', 0,
      'confidence', 0.94,
      'margin', 0.88
    )
  ) ->> 'replayed'),
  'true',
  'Identical retry replays existing event without duplicate rows'
);

-- Attempt conflict with mutated payload_hash is rejected
select throws_ok(
  $$select public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000001',
    repeat('b', 64),
    'temporal-v2',
    jsonb_build_object(
      'attempt_id', 'b2000000-0000-4000-8000-000000000001',
      'model_version', 'temporal-v2',
      'decision', 'RECOGNIZED',
      'label', 'Apa',
      'class_index', 0
    )
  )$$,
  '23514',
  null,
  'Reusing attempt_id with different payload hash raises 23514'
);

-- Forged label not matching class_index in word_model_versions is rejected
select throws_ok(
  $$select public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000002',
    repeat('c', 64),
    'temporal-v2',
    jsonb_build_object(
      'attempt_id', 'b2000000-0000-4000-8000-000000000002',
      'model_version', 'temporal-v2',
      'decision', 'RECOGNIZED',
      'label', 'FakeWord',
      'class_index', 0
    )
  )$$,
  '23514',
  null,
  'Label mismatch against model class_index is rejected'
);

-- Unrecognized event records cleanly with null label
select is(
  (public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000003',
    repeat('d', 64),
    'temporal-v2',
    jsonb_build_object(
      'attempt_id', 'b2000000-0000-4000-8000-000000000003',
      'model_version', 'temporal-v2',
      'decision', 'UNRECOGNIZED',
      'label', null,
      'class_index', null
    )
  ) -> 'event' ->> 'user_id'),
  'b1000000-0000-4000-8000-000000000001',
  'Event user_id is strictly bound to auth.uid()'
);

-- Owner sees both events; other user sees zero via RLS
select is(
  (select count(*)::integer from public.word_recognition_events),
  2,
  'Owner reads own client-recorded word events via RLS'
);

select set_config('request.jwt.claims', '{"sub":"b1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is(
  (select count(*)::integer from public.word_recognition_events),
  0,
  'Other user cannot read owner word events'
);

-- Anonymous caller is denied
set local role anon;
select throws_ok(
  $$select public.word_record_client_event(
    'b2000000-0000-4000-8000-000000000004',
    repeat('e', 64),
    'temporal-v2',
    '{"decision":"UNRECOGNIZED","label":null,"attempt_id":"b2000000-0000-4000-8000-000000000004","model_version":"temporal-v2"}'::jsonb
  )$$,
  '42501',
  null,
  'Anon caller receives permission denied on word_record_client_event'
);

reset role;
select * from finish();
rollback;
