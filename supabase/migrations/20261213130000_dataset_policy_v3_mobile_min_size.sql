-- Lower minimum contribution file size from 512 KiB to 64 KiB for mobile compatibility
-- (Android Chrome VBR encoders on 3-5s clips) via a new policy snapshot dataset-video-v3.
-- Preserves consent_version = 'dataset-consent-v2' and all historical v1/v2 policy rows.
begin;

create or replace function private.dataset_activate_approved_policy(p_created_by uuid)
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
    'dataset-video-v3', 3000, 7000, 360, 1920, 65536, 20971520,
    array['video/webm', 'video/mp4'], true, p_created_by, now(),
    5000, 3, 1280, 720, 30, 2500000, 7, 'dataset-consent-v2',
    $consent$Saya menyetujui penggunaan rekaman video yang saya kontribusikan untuk keperluan penelitian dan pengembangan Signify AI. Saya memahami bahwa rekaman akan melalui pemeriksaan teknis server (durasi, resolusi, FPS, kestabilan frame, dan bitrate), analisis kondisi perekaman otomatis secara lokal di browser (jarak framing, pencahayaan, orientasi tubuh kasar, kompleksitas latar belakang, serta visibilitas tangan dan bahu tanpa menyimpan data biometrik identitas), peninjauan oleh kurator BISINDO, serta proses preprocessing apabila disetujui.
Video asli disimpan secara privat dan dapat dihapus setelah hasil preprocessing dan ekspor dataset terverifikasi. Hasil pengolahan berupa rangkaian gambar dan metadata terstruktur non-biometrik dapat disimpan serta digunakan untuk pengembangan dan evaluasi model pengenalan BISINDO dengan akses terbatas kepada pihak yang berwenang.
Saya memberikan persetujuan ini secara sukarela.$consent$
  ) on conflict (version) do update set
    is_active = true,
    min_size_bytes = excluded.min_size_bytes,
    consent_version = excluded.consent_version,
    consent_text = excluded.consent_text
  returning id into policy_id;
  return policy_id;
end;
$$;

do $$
declare creator uuid;
begin
  select user_id into creator from public.profiles where role = 'curator' order by created_at, user_id limit 1;
  if creator is not null then perform private.dataset_activate_approved_policy(creator); end if;
end;
$$;

commit;
