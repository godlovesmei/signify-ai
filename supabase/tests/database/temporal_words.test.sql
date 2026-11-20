begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users(id,email,raw_user_meta_data) values
('a1000000-0000-4000-8000-000000000001','word-owner@example.test','{}'),
('a1000000-0000-4000-8000-000000000002','word-other@example.test','{}');

select ok((select relrowsecurity from pg_class where oid='public.word_recognition_events'::regclass), 'Word event table has RLS');
select ok(not has_table_privilege('authenticated','public.word_recognition_events','INSERT'), 'Browser cannot forge predictions');
select ok(not has_function_privilege('anon','public.word_record_event(uuid,uuid,text,text,jsonb)','EXECUTE'), 'Anonymous callers cannot write word events');
select ok(not has_function_privilege('authenticated','public.word_record_event(uuid,uuid,text,text,jsonb)','EXECUTE'), 'Authenticated clients cannot call trusted event RPC');

set local role service_role;
select lives_ok($$select public.word_register_model(jsonb_build_object(
 'model_version','synthetic-word-v1','artifact_hash',repeat('a',64),
 'labels',(select jsonb_agg('Word '||i) from generate_series(0,39) i),
 'feature_version','synthetic-feature','preprocess_hash',repeat('b',64),'release_stage','experimental'))$$,
 'Trusted backend registers an immutable model');
select throws_ok($$select public.word_register_model(jsonb_build_object(
 'model_version','synthetic-word-v1','artifact_hash',repeat('c',64),
 'labels',(select jsonb_agg('Word '||i) from generate_series(0,39) i),
 'feature_version','synthetic-feature','preprocess_hash',repeat('b',64),'release_stage','experimental'))$$,
 '23514',null,'Same model version cannot silently point at different weights');

select is((public.word_record_event('a1000000-0000-4000-8000-000000000001',
 'a2000000-0000-4000-8000-000000000001',repeat('d',64),'synthetic-word-v1',
 '{"decision":"RECOGNIZED","label":"Word 0","class_index":0,"attempt_id":"a2000000-0000-4000-8000-000000000001","model_version":"synthetic-word-v1"}') ->> 'replayed'),
 'false','First final prediction creates an event');
select is((public.word_record_event('a1000000-0000-4000-8000-000000000001',
 'a2000000-0000-4000-8000-000000000001',repeat('d',64),'synthetic-word-v1',
 '{"decision":"RECOGNIZED","label":"Word 0","class_index":0,"attempt_id":"a2000000-0000-4000-8000-000000000001","model_version":"synthetic-word-v1"}') ->> 'replayed'),
 'true','Identical retry replays the same event');
select is((select count(*)::integer from public.word_recognition_events where user_id='a1000000-0000-4000-8000-000000000001'),1,'Retry does not create duplicate history');
select throws_ok($$select public.word_record_event('a1000000-0000-4000-8000-000000000001',
 'a2000000-0000-4000-8000-000000000001',repeat('e',64),'synthetic-word-v1',
 '{"decision":"RECOGNIZED","label":"Word 0","class_index":0,"attempt_id":"a2000000-0000-4000-8000-000000000001","model_version":"synthetic-word-v1"}')$$,
 '23514',null,'Attempt ID cannot be reused with a different payload');
select throws_ok($$select public.word_record_event('a1000000-0000-4000-8000-000000000001',
 'a2000000-0000-4000-8000-000000000002',repeat('e',64),'synthetic-word-v1',
 '{"decision":"RECOGNIZED","label":"Foreign label","class_index":0,"attempt_id":"a2000000-0000-4000-8000-000000000002","model_version":"synthetic-word-v1"}')$$,
 '23514',null,'Prediction label must match its model class index');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select count(*)::integer from public.word_recognition_events),1,'Owner can read own word history');
select set_config('request.jwt.claims','{"sub":"a1000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select is((select count(*)::integer from public.word_recognition_events),0,'Other user cannot read guessed word events');
select throws_ok($$select public.word_record_event('a1000000-0000-4000-8000-000000000002',
 'a2000000-0000-4000-8000-000000000003',repeat('e',64),'synthetic-word-v1','{}')$$,
 '42501',null,'User cannot invoke trusted inference writer');
set local role anon;
select throws_ok($$select * from public.word_recognition_events$$,'42501',null,'Anonymous users cannot list word events');
reset role;
select * from finish();
rollback;
