-- Allow content-addressed immutable preprocessed artifact object paths
-- ({contribution_id}/{preprocess_version}/{left(artifact_sha256, 16)}/preprocessed.tar.gz)
-- alongside legacy paths ({contribution_id}/{preprocess_version}/preprocessed.tar.gz)
-- so re-preprocessing after a curator final-label edit never overwrites a CDN-cached key.
begin;

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select conname
    from pg_constraint
    where conrelid = 'public.dataset_preprocessing_jobs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%artifact_object_path%'
      and pg_get_constraintdef(oid) like '%preprocessed.tar.gz%'
  loop
    execute format(
      'alter table public.dataset_preprocessing_jobs drop constraint %I',
      v_constraint.conname
    );
  end loop;
end;
$$;

alter table public.dataset_preprocessing_jobs
  add constraint dataset_preprocessing_jobs_artifact_object_path_check check (
    artifact_object_path is null
    or artifact_object_path = contribution_id::text || '/' || preprocess_version || '/preprocessed.tar.gz'
    or (
      artifact_sha256 is not null
      and artifact_object_path = contribution_id::text || '/' || preprocess_version || '/' || left(artifact_sha256, 16) || '/preprocessed.tar.gz'
    )
  );

notify pgrst, 'reload schema';
commit;
