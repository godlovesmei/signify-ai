begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
insert into auth.users(id,email,raw_user_meta_data) values
('77000000-0000-4000-8000-000000000001','curator@example.test','{}'),
('77000000-0000-4000-8000-000000000002','contributor@example.test','{"role":"curator"}');
select is((select role from public.profiles where user_id='77000000-0000-4000-8000-000000000002'),'user','Metadata cannot grant curator privileges');
select throws_ok($$update public.profiles set role='admin' where user_id='77000000-0000-4000-8000-000000000001'$$,'23514',null,'Only user and curator roles exist');
update public.profiles set role='curator' where user_id='77000000-0000-4000-8000-000000000001';
select lives_ok($$select private.dataset_activate_approved_policy('77000000-0000-4000-8000-000000000001')$$,'Real curator can be attributed to the approved policy');
select is((select version from public.dataset_video_policies where is_active),'dataset-video-v3','Active policy version is v3');
select is((select min_size_bytes from public.dataset_video_policies where is_active),65536::bigint,'Minimum size is 64 KiB for mobile compatibility');
select is((select max_size_bytes from public.dataset_video_policies where is_active),20971520::bigint,'Maximum size is twenty MiB');
select is((select recommended_duration_ms from public.dataset_video_policies where is_active),4000,'Four seconds recommended');
select is((select countdown_seconds from public.dataset_video_policies where is_active),3,'Countdown configured separately');
select is((select recording_width from public.dataset_video_policies where is_active),1280,'Capture target width');
select is((select recording_height from public.dataset_video_policies where is_active),720,'Capture target height');
select is((select recording_fps from public.dataset_video_policies where is_active),30,'Capture target FPS');
select is((select min_short_side_px from public.dataset_video_policies where is_active),360,'Acceptance differs from capture target');
select is((select review_target_days from public.dataset_video_policies where is_active),7,'Calendar review target');
select is((select consent_version from public.dataset_video_policies where is_active),'dataset-consent-v2','Approved consent version');

select is((select count(*)::int from public.dataset_labels where is_active),40,'All 40 canonical BISINDO labels are pre-seeded and active');
select is((select count(distinct lower(btrim(display_name)))::int from public.dataset_labels where is_active),40,'Pre-seeded canonical labels have zero case-insensitive duplicates');
select ok(exists (select 1 from public.dataset_labels where display_name='Apa Kabar' and is_active),'Canonical multi-word label Apa Kabar exists');
select ok(exists (select 1 from public.dataset_labels where display_name='Terima Kasih' and is_active),'Canonical multi-word label Terima Kasih exists');
select is(private.dataset_seed_canonical_labels(),40,'Canonical label seeding helper processes all 40 words idempotently');
select is((select count(*)::int from public.dataset_labels where is_active),40,'Re-running canonical label seed creates zero duplicates');

-- Verify legacy dev-style label (random word_* code + lowercase display_name) is normalized in place without duplicates
delete from public.dataset_labels where code = 'belajar';
insert into public.dataset_labels (code, display_name, is_active) values ('word_legacy_dev_belajar', 'belajar', false);
select is(private.dataset_seed_canonical_labels(),40,'Re-seeding with legacy lowercase word_* label succeeds');
select is((select count(*)::int from public.dataset_labels where lower(btrim(display_name))='belajar'),1,'Legacy lowercase label is reused without creating a duplicate');
select is((select display_name from public.dataset_labels where code='word_legacy_dev_belajar'),'Belajar','Legacy lowercase label display_name is normalized to canonical casing');
select ok((select is_active from public.dataset_labels where code='word_legacy_dev_belajar'),'Legacy inactive label is reactivated');

create function pg_temp.seed_video(p_id uuid,p_size bigint default 65536,p_consent text default 'dataset-consent-v2')
returns void language sql as $$
insert into public.dataset_contributions(
  id,user_id,proposed_label_text,video_object_path,size_bytes,duration_ms,width,height,mime_type,
  source_sha256,video_policy_id,validated_at,consent_version,consented_at,signer_pseudonym,
  recording_session_id,assessment_schema_version,frame_count,frame_orientation,server_media_metrics,
  client_assessment_status,distance_bucket,lighting_bucket,orientation_bucket,background_bucket,
  device_category,quality_tier,hand_visibility_ratio,shoulder_visibility_ratio,client_assessment_metrics
)
select p_id,'77000000-0000-4000-8000-000000000002','Word','77000000-0000-4000-8000-000000000002/'||p_id||'/video',p_size,5000,1280,720,'video/webm',
  repeat('a',64),id,now(),p_consent,now(),'synthetic',
  '77000000-0000-4000-8000-000000000099'::uuid,'dataset.assessment.v1',150,'landscape',
  '{"analyzer_version":"ffmpeg-framecrc-v1","frame_drop_ratio":0.0,"pts_jitter_ms":1.2,"bitrate_kbps":2400.0,"aspect_ratio":1.7778,"unique_crc_ratio":1.0}'::jsonb,
  'measured','medium','low_light','slight_left','cluttered','mobile','challenging_usable',0.909,1.000,
  '{"analyzer_version":"browser-mp-0.10.21-v1","frames_analyzed":11,"flags":["low_light_usable"]}'::jsonb
from public.dataset_video_policies where is_active;
$$;
select throws_ok($$select pg_temp.seed_video(gen_random_uuid(),65535)$$,'23514',null,'Backend-independent database rejects undersized contribution');
select throws_ok($$select pg_temp.seed_video(gen_random_uuid(),65536,'stale-version')$$,'23514',null,'Database rejects stale consent');
select throws_ok($$
  insert into public.dataset_contributions(
    id,user_id,proposed_label_text,video_object_path,size_bytes,duration_ms,width,height,mime_type,
    source_sha256,video_policy_id,validated_at,consent_version,consented_at,signer_pseudonym,
    client_assessment_status,quality_tier
  )
  select '77000000-0000-4000-8000-000000000031','77000000-0000-4000-8000-000000000002','Word',
    '77000000-0000-4000-8000-000000000002/77000000-0000-4000-8000-000000000031/video',
    524288,5000,1280,720,'video/webm',repeat('a',64),id,now(),'dataset-consent-v2',now(),'synthetic',
    'unavailable','high'
  from public.dataset_video_policies where is_active
$$,'23514',null,'Unavailable client assessment cannot declare a quality_tier');
select throws_ok($$
  insert into public.dataset_contributions(
    id,user_id,proposed_label_text,video_object_path,size_bytes,duration_ms,width,height,mime_type,
    source_sha256,video_policy_id,validated_at,consent_version,consented_at,signer_pseudonym,
    client_assessment_metrics
  )
  select '77000000-0000-4000-8000-000000000032','77000000-0000-4000-8000-000000000002','Word',
    '77000000-0000-4000-8000-000000000002/77000000-0000-4000-8000-000000000032/video',
    524288,5000,1280,720,'video/webm',repeat('a',64),id,now(),'dataset-consent-v2',now(),'synthetic',
    jsonb_build_object('pad', repeat('x', 4100))
  from public.dataset_video_policies where is_active
$$,'23514',null,'Database rejects oversized client_assessment_metrics JSONB');
select pg_temp.seed_video('77000000-0000-4000-8000-000000000030');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"77000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select ok(not private.is_dataset_curator(),'Regular user has no curator authority');
select throws_ok($$update public.profiles set role='curator' where user_id=auth.uid()$$,'42501',null,'User cannot self-promote');
select throws_ok($$select public.dataset_create_export(array['77000000-0000-4000-8000-000000000030'::uuid])$$,'42501',null,'User cannot export');
select throws_ok($$select public.dataset_retry_preprocessing('77000000-0000-4000-8000-000000000030')$$,'42501',null,'User cannot retry');
select throws_ok($$select public.dataset_activate_approved_policy(auth.uid())$$,'42501',null,'Browser cannot activate policy');
select throws_ok($$select public.dataset_configure_serverless_worker('https://signifygesture.me/api/internal/dataset-worker',repeat('x',64),true)$$,'42501',null,'Browser cannot configure worker');
select throws_ok($$select public.dataset_update_proposed_label('77000000-0000-4000-8000-000000000030',1,null,null)$$,'22023',null,'Proposed label update rejects empty label and text');
select is((public.dataset_update_proposed_label('77000000-0000-4000-8000-000000000030',1,(select id from public.dataset_labels where code='berapa'),null)->>'revision'),'2','Owner can edit proposed label while PENDING');
select throws_ok($$select public.dataset_update_proposed_label('77000000-0000-4000-8000-000000000030',1,null,'Stale edit')$$,'40001',null,'Stale revision is rejected on proposed label edit');

select set_config('request.jwt.claims','{"sub":"77000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select ok(private.is_dataset_curator(),'Database profile authorizes curator');
select is((select count(*)::int from public.dataset_contributions),1,'Curator sees cross-owner queue');
select throws_ok($$select public.dataset_update_proposed_label('77000000-0000-4000-8000-000000000030',2,null,'Not owner')$$,'42501',null,'Non-owner curator cannot edit contributor proposed label');
select throws_ok($$select public.dataset_create_export(array['77000000-0000-4000-8000-000000000030'::uuid])$$,'23514',null,'PENDING cannot enter export');
select is((public.dataset_review_contribution('77000000-0000-4000-8000-000000000030',2,'APPROVED',null,null,'Final word')->>'status'),'APPROVED','Approval works immediately without waiting seven days');
select set_config('request.jwt.claims','{"sub":"77000000-0000-4000-8000-000000000002","role":"authenticated"}',true);
select throws_ok($$select public.dataset_update_proposed_label('77000000-0000-4000-8000-000000000030',3,null,'Late edit')$$,'23514',null,'Owner cannot edit proposed label once APPROVED');
select set_config('request.jwt.claims','{"sub":"77000000-0000-4000-8000-000000000001","role":"authenticated"}',true);
select is((select status from public.dataset_preprocessing_jobs where contribution_id='77000000-0000-4000-8000-000000000030'),'QUEUED','Approval atomically queues preprocessing');
select throws_ok($$select public.dataset_create_export(array['77000000-0000-4000-8000-000000000030'::uuid])$$,'23514',null,'APPROVED without READY cannot enter export');
reset role;
update public.dataset_preprocessing_jobs set status='FAILED',error_code='test',error_message='Synthetic failure' where contribution_id='77000000-0000-4000-8000-000000000030';
set local role authenticated;
select is((public.dataset_retry_preprocessing('77000000-0000-4000-8000-000000000030')->>'status'),'QUEUED','Curator retries failed preprocessing');
reset role;
update public.dataset_preprocessing_jobs set status='READY',artifact_object_path=contribution_id::text||'/bisindo.frames.v1/preprocessed.tar.gz',
artifact_sha256=repeat('b',64),artifact_size_bytes=1000,frame_count=75,target_fps=15,output_width=640,output_height=360,frame_format='jpeg',frames_json_sha256=repeat('c',64),integrity_verified_at=now(),completed_at=now()
where contribution_id='77000000-0000-4000-8000-000000000030';
set local role authenticated;
select lives_ok($$select public.dataset_create_export(array['77000000-0000-4000-8000-000000000030'::uuid])$$,'Curator exports active APPROVED and READY candidate');
select is((select manifest_version from public.dataset_exports limit 1),'bisindo.frames.v2','Default export manifest version is bisindo.frames.v2');
select is((select metadata_snapshot->>'lighting_bucket' from public.dataset_export_items limit 1),'low_light','Export item snapshot captures assessment metadata');
select is((select metadata_snapshot->>'frame_orientation' from public.dataset_export_items limit 1),'landscape','Export item snapshot captures authoritative frame orientation');
select is((select count(*)::int from public.dataset_exports),1,'Curator sees export history');
select is((select raw_retention_state from public.dataset_contributions where id='77000000-0000-4000-8000-000000000030'),'RETAINED','Queued export does not purge raw video');
select is((public.dataset_review_contribution('77000000-0000-4000-8000-000000000030',3,'APPROVED',(select id from public.dataset_labels where code='dimana'),null,null)->>'revision'),'4','Curator can edit final label on an APPROVED retained contribution');
select is((select status from public.dataset_preprocessing_jobs where contribution_id='77000000-0000-4000-8000-000000000030'),'QUEUED','Curator final-label correction re-queues preprocessing');
select is((select count(*)::int from public.dataset_curation_reviews where contribution_id='77000000-0000-4000-8000-000000000030'),2,'Curator final-label edit preserves immutable review history');
reset role;
select throws_ok($$update public.dataset_preprocessing_jobs set status='READY',artifact_object_path=contribution_id::text||'/bisindo.frames.v1/0000000000000000/preprocessed.tar.gz',artifact_sha256=repeat('e',64),artifact_size_bytes=1000,frame_count=75,target_fps=15,output_width=640,output_height=360,frame_format='jpeg',frames_json_sha256=repeat('f',64),integrity_verified_at=now(),completed_at=now() where contribution_id='77000000-0000-4000-8000-000000000030'$$,'23514',null,'Content-addressed artifact path must match left(artifact_sha256, 16)');
select lives_ok($$update public.dataset_preprocessing_jobs set status='READY',artifact_object_path=contribution_id::text||'/bisindo.frames.v1/'||repeat('e',16)||'/preprocessed.tar.gz',artifact_sha256=repeat('e',64),artifact_size_bytes=1000,frame_count=75,target_fps=15,output_width=640,output_height=360,frame_format='jpeg',frames_json_sha256=repeat('f',64),integrity_verified_at=now(),completed_at=now() where contribution_id='77000000-0000-4000-8000-000000000030'$$,'Re-preprocessed job accepts content-addressed immutable artifact path');
update public.dataset_contributions set raw_retention_state='PURGED', raw_video_purged_at=now(), raw_video_purged_by_export_id=(select id from public.dataset_exports limit 1) where id='77000000-0000-4000-8000-000000000030';
set local role authenticated;
select throws_ok($$select public.dataset_review_contribution('77000000-0000-4000-8000-000000000030',4,'APPROVED',(select id from public.dataset_labels where code='halo'),null,null)$$,'23514',null,'Curator cannot re-approve to QUEUED after raw video purge');
select throws_ok($$update public.profiles set role='curator' where user_id='77000000-0000-4000-8000-000000000002'$$,'42501',null,'Curator cannot promote other accounts');
reset role;
update public.profiles set role='user' where user_id='77000000-0000-4000-8000-000000000001';
set local role authenticated;
select ok(not private.is_dataset_curator(),'Database role removal applies to same JWT');
select is((select count(*)::int from public.dataset_exports),0,'Revocation removes export visibility');
select is((select count(*)::int from public.dataset_contributions),0,'Revocation removes cross-owner access');
select throws_ok($$select public.dataset_create_export(array['77000000-0000-4000-8000-000000000030'::uuid])$$,'42501',null,'Revoked curator cannot export');
select throws_ok($$select public.dataset_retry_preprocessing('77000000-0000-4000-8000-000000000030')$$,'42501',null,'Revoked curator cannot retry');
reset role;
select * from finish();
rollback;
