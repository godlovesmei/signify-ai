begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users(id, email, raw_user_meta_data) values
('c1000000-0000-4000-8000-000000000001', 'word-practice-one@example.test', '{}'),
('c1000000-0000-4000-8000-000000000002', 'word-practice-two@example.test', '{}');

-- Privilege & least-privilege invariants
select ok(
  not has_table_privilege('authenticated', 'public.word_practice_attempts', 'INSERT'),
  'Authenticated role cannot INSERT directly into word_practice_attempts'
);
select ok(
  not has_table_privilege('authenticated', 'public.word_practice_attempts', 'UPDATE'),
  'Authenticated role cannot UPDATE directly in word_practice_attempts'
);
select ok(
  not has_table_privilege('authenticated', 'public.word_practice_attempts', 'DELETE'),
  'Authenticated role cannot DELETE directly from word_practice_attempts'
);
select ok(
  not has_table_privilege('authenticated', 'public.word_reference_media', 'INSERT'),
  'Authenticated role cannot INSERT into word_reference_media'
);
select ok(
  not has_function_privilege('anon', 'public.get_word_practice_stats(text)', 'EXECUTE'),
  'Anonymous caller cannot call get_word_practice_stats'
);
select ok(
  not has_function_privilege('anon', 'public.record_word_practice_attempt(uuid,uuid,text,boolean,text,text,numeric,text,timestamptz,text)', 'EXECUTE'),
  'Anonymous caller cannot call record_word_practice_attempt'
);
select ok(
  not has_function_privilege('anon', 'public.reset_word_practice_stats(uuid,text)', 'EXECUTE'),
  'Anonymous caller cannot call reset_word_practice_stats'
);

-- Storage bucket invariant (without disturbing Bunga private dataset buckets)
select ok(
  exists(select 1 from storage.buckets where id = 'word-reference-videos' and public = true),
  'word-reference-videos bucket exists and is public read-only'
);
select ok(
  not exists(select 1 from storage.buckets where id in ('dataset-contribution-videos', 'dataset-export-archives') and public = true),
  'Private dataset contribution buckets remain private'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

-- Initial stats contain all 40 labels with zero totals
select is(
  (select count(*)::integer from jsonb_object_keys(public.get_word_practice_stats('temporal-v2') -> 'byWord')),
  40,
  'Default word practice stats pre-populate all 40 temporal-v2 labels'
);
select is(
  (public.get_word_practice_stats('temporal-v2') ->> 'totalAttempts')::integer,
  0,
  'Default totalAttempts is 0'
);

-- Record matched attempt
select is(
  (public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000001',
    'Halo',
    true,
    'matched',
    'Halo',
    0.95,
    'temporal-v2',
    '2026-12-07T01:00:00Z',
    'reference_shortcut'
  ) ->> 'currentStreak')::integer,
  1,
  'First matched word attempt increments currentStreak to 1'
);

-- Idempotent retry does not double-count
select is(
  (public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000001',
    'Halo',
    true,
    'matched',
    'Halo',
    0.95,
    'temporal-v2',
    '2026-12-07T01:00:00Z',
    'reference_shortcut'
  ) ->> 'totalAttempts')::integer,
  1,
  'Retrying the same attempt_id is idempotent'
);

-- Mismatched attempt resets currentStreak while preserving bestStreak
select is(
  (public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000002',
    'Terima Kasih',
    false,
    'mismatched',
    'Halo',
    0.72,
    'temporal-v2',
    '2026-12-07T01:01:00Z',
    'practice_page'
  ) ->> 'bestStreak')::integer,
  1,
  'Mismatched attempt preserves bestStreak'
);
select is(
  (public.get_word_practice_stats('temporal-v2') ->> 'currentStreak')::integer,
  0,
  'Mismatched attempt resets currentStreak to 0'
);

-- Validation rejections
select throws_ok(
  $$select public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000002',
    'c2000000-0000-4000-8000-000000000003',
    'Halo',
    true,
    'matched'
  )$$,
  '42501',
  null,
  'Expected user ID mismatch is rejected with 42501'
);
select throws_ok(
  $$select public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000004',
    'NotInVocabulary',
    true,
    'matched'
  )$$,
  '22023',
  null,
  'Unknown word label is rejected with 22023'
);
select throws_ok(
  $$select public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000001',
    'c2000000-0000-4000-8000-000000000005',
    'Halo',
    true,
    'skipped'
  )$$,
  '22023',
  null,
  'Inconsistent is_correct/outcome pair is rejected with 22023'
);

-- Restrictive storage write block prevents authenticated upload to reference bucket
select throws_ok(
  $$insert into storage.objects(bucket_id, name) values ('word-reference-videos', 'temporal-v2/evil.mp4')$$,
  '42501',
  null,
  'Authenticated user cannot upload objects into word-reference-videos'
);

-- Switch to User Two: cross-user isolation & attempt_id collision rejection
select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

select is(
  (public.get_word_practice_stats('temporal-v2') ->> 'totalAttempts')::integer,
  0,
  'User Two cannot see User One word practice attempts'
);
select throws_ok(
  $$select public.record_word_practice_attempt(
    'c1000000-0000-4000-8000-000000000002',
    'c2000000-0000-4000-8000-000000000001',
    'Halo',
    true,
    'matched'
  )$$,
  '42501',
  null,
  'Reusing another user attempt_id is rejected with 42501'
);

-- Reset by User Two does not wipe User One
select lives_ok(
  $$select public.reset_word_practice_stats('c1000000-0000-4000-8000-000000000002', 'temporal-v2')$$,
  'User Two can reset own word practice stats'
);

select set_config('request.jwt.claims', '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is(
  (public.get_word_practice_stats('temporal-v2') ->> 'totalAttempts')::integer,
  2,
  'User One attempts remain intact after User Two reset'
);

select is(
  (public.reset_word_practice_stats('c1000000-0000-4000-8000-000000000001', 'temporal-v2') ->> 'totalAttempts')::integer,
  0,
  'User One can reset own word practice stats back to 0'
);

select * from finish();
rollback;
