-- One versioned policy is the source of recording targets, acceptance limits,
-- calendar-day review targets, and the exact consent approved by the owner.
begin;
alter table public.dataset_video_policies
  add column min_size_bytes bigint not null default 0 check (min_size_bytes >= 0),
  add column recommended_duration_ms integer check (recommended_duration_ms > 0),
  add column countdown_seconds integer check (countdown_seconds between 0 and 10),
  add column recording_width integer check (recording_width > 0),
  add column recording_height integer check (recording_height > 0),
  add column recording_fps integer check (recording_fps between 1 and 60),
  add column recording_video_bits_per_second integer check (recording_video_bits_per_second > 0),
  add column review_target_days integer not null default 7 check (review_target_days between 1 and 60),
  add column consent_version text,
  add column consent_text text,
  add constraint dataset_policy_size_range check (max_size_bytes >= min_size_bytes),
  add constraint dataset_policy_recommended_duration check (
    recommended_duration_ms between min_duration_ms and max_duration_ms
  ),
  add constraint dataset_policy_consent_complete check (
    (consent_version is null and consent_text is null)
    or (consent_version is not null and consent_text is not null
        and nullif(btrim(consent_version), '') is not null and nullif(btrim(consent_text), '') is not null)
  );

create function private.dataset_activate_approved_policy(p_created_by uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare policy_id uuid;
begin
  if not exists (select 1 from public.profiles where user_id = p_created_by and role = 'curator') then
    raise exception 'Policy approval requires a curator profile' using errcode = '42501';
  end if;
  update public.dataset_video_policies set is_active = false where is_active;
  insert into public.dataset_video_policies (
    version, min_duration_ms, max_duration_ms, min_short_side_px, max_long_side_px,
    min_size_bytes, max_size_bytes, allowed_mime_types, is_active, created_by, approved_at,
    recommended_duration_ms, countdown_seconds, recording_width, recording_height, recording_fps,
    recording_video_bits_per_second, review_target_days, consent_version, consent_text
  ) values (
    'dataset-video-v1', 3000, 7000, 360, 1920, 524288, 20971520,
    array['video/webm', 'video/mp4'], true, p_created_by, now(),
    5000, 3, 1280, 720, 30, 2500000, 7, 'dataset-consent-v1',
    $consent$Saya menyetujui penggunaan rekaman video yang saya kontribusikan untuk keperluan penelitian dan pengembangan Signify AI. Saya memahami bahwa rekaman akan melalui validasi teknis, peninjauan oleh kurator BISINDO, serta proses preprocessing apabila disetujui.
Video asli disimpan secara privat dan dapat dihapus setelah hasil preprocessing dan ekspor dataset terverifikasi. Hasil pengolahan berupa rangkaian gambar dan metadata dapat disimpan serta digunakan untuk pengembangan model pengenalan BISINDO dengan akses terbatas kepada pihak yang berwenang.
Saya memberikan persetujuan ini secara sukarela.$consent$
  ) on conflict (version) do update set is_active = true returning id into policy_id;
  return policy_id;
end;
$$;
revoke all on function private.dataset_activate_approved_policy(uuid) from public, anon, authenticated, service_role;

create function public.dataset_activate_approved_policy(p_created_by uuid)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.role()) is distinct from 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  return private.dataset_activate_approved_policy(p_created_by);
end;
$$;
revoke all on function public.dataset_activate_approved_policy(uuid) from public, anon, authenticated;
grant execute on function public.dataset_activate_approved_policy(uuid) to service_role;

do $$
declare creator uuid;
begin
  select user_id into creator from public.profiles where role = 'curator' order by created_at, user_id limit 1;
  if creator is not null then perform private.dataset_activate_approved_policy(creator); end if;
end;
$$;

create function private.dataset_check_shared_policy()
returns trigger language plpgsql security invoker set search_path = ''
as $$
declare p public.dataset_video_policies%rowtype;
begin
  select * into p from public.dataset_video_policies where id = new.video_policy_id;
  if new.size_bytes < p.min_size_bytes then
    raise exception 'Video is below the approved minimum file size' using errcode = '23514';
  end if;
  if p.consent_version is not null and new.consent_version is distinct from p.consent_version then
    raise exception 'Explicit consent to the active version is required' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.dataset_check_shared_policy() from public, anon, authenticated, service_role;
create trigger dataset_check_shared_policy before insert on public.dataset_contributions
  for each row execute function private.dataset_check_shared_policy();

create function private.dataset_review_sla_summary()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare days integer; overdue bigint;
begin
  if not private.is_dataset_curator() then
    raise exception 'Curator required' using errcode = '42501';
  end if;
  select review_target_days into days from public.dataset_video_policies where is_active;
  select count(*) into overdue
    from public.dataset_contributions c join public.dataset_video_policies p on p.id = c.video_policy_id
    where c.deleted_at is null and c.status = 'PENDING'
      and c.created_at + make_interval(days => p.review_target_days) < now();
  return jsonb_build_object('target_days', days, 'overdue_pending', overdue,
                           'cutoff_at', now() - make_interval(days => days));
end;
$$;
revoke all on function private.dataset_review_sla_summary() from public, anon, authenticated, service_role;
grant execute on function private.dataset_review_sla_summary() to authenticated;
create function public.dataset_review_sla_summary()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.dataset_review_sla_summary(); $$;
revoke all on function public.dataset_review_sla_summary() from public, anon, authenticated, service_role;
grant execute on function public.dataset_review_sla_summary() to authenticated;

-- Storage rejects oversized direct uploads before any function downloads them.
update storage.buckets set file_size_limit = 20971520,
  allowed_mime_types = array['video/webm', 'video/mp4']
  where id = 'dataset-contribution-videos';

notify pgrst, 'reload schema';
commit;
