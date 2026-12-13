-- Pre-seed all 40 canonical BISINDO word labels idempotently (safe against existing
-- dev rows with random word_* codes or different casing) and update the active
-- dataset-video-v3 policy's recommended_duration_ms from 5000 ms to 4000 ms while
-- preserving consent_version = 'dataset-consent-v2'.
begin;

create or replace function private.dataset_seed_canonical_labels()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
  v_existing_id uuid;
  v_processed integer := 0;
begin
  for item in
    select *
    from (
      values
        ('apa', 'Apa'),
        ('apa_kabar', 'Apa Kabar'),
        ('bagaimana', 'Bagaimana'),
        ('baik', 'Baik'),
        ('belajar', 'Belajar'),
        ('berapa', 'Berapa'),
        ('berdiri', 'Berdiri'),
        ('bingung', 'Bingung'),
        ('dia', 'Dia'),
        ('dimana', 'Dimana'),
        ('duduk', 'Duduk'),
        ('halo', 'Halo'),
        ('kalian', 'Kalian'),
        ('kami', 'Kami'),
        ('kamu', 'Kamu'),
        ('kapan', 'Kapan'),
        ('kemana', 'Kemana'),
        ('kita', 'Kita'),
        ('makan', 'Makan'),
        ('mandi', 'Mandi'),
        ('marah', 'Marah'),
        ('melihat', 'Melihat'),
        ('membaca', 'Membaca'),
        ('menulis', 'Menulis'),
        ('mereka', 'Mereka'),
        ('minum', 'Minum'),
        ('pendek', 'Pendek'),
        ('ramah', 'Ramah'),
        ('sabar', 'Sabar'),
        ('saya', 'Saya'),
        ('sedih', 'Sedih'),
        ('selamat_malam', 'Selamat Malam'),
        ('selamat_pagi', 'Selamat Pagi'),
        ('selamat_siang', 'Selamat Siang'),
        ('selamat_sore', 'Selamat Sore'),
        ('senang', 'Senang'),
        ('siapa', 'Siapa'),
        ('terima_kasih', 'Terima Kasih'),
        ('tidur', 'Tidur'),
        ('tinggi', 'Tinggi')
    ) as canonical(code, display_name)
  loop
    v_existing_id := null;

    select id
    into v_existing_id
    from public.dataset_labels
    where code = item.code
    limit 1;

    if v_existing_id is null then
      select id
      into v_existing_id
      from public.dataset_labels
      where lower(regexp_replace(btrim(display_name), '\s+', ' ', 'g')) = lower(item.display_name)
      order by is_active desc, created_at asc, id asc
      limit 1;
    end if;

    if v_existing_id is not null then
      update public.dataset_labels
      set display_name = item.display_name,
          is_active = true
      where id = v_existing_id;
    else
      insert into public.dataset_labels (code, display_name, is_active)
      values (item.code, item.display_name, true)
      on conflict (code) do update
        set display_name = excluded.display_name,
            is_active = true;
    end if;

    v_processed := v_processed + 1;
  end loop;

  return v_processed;
end;
$$;

revoke all on function private.dataset_seed_canonical_labels() from public, anon, authenticated;
grant execute on function private.dataset_seed_canonical_labels() to service_role;

select private.dataset_seed_canonical_labels();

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
    4000, 3, 1280, 720, 30, 2500000, 7, 'dataset-consent-v2',
    $consent$Saya menyetujui penggunaan rekaman video yang saya kontribusikan untuk keperluan penelitian dan pengembangan Signify AI. Saya memahami bahwa rekaman akan melalui pemeriksaan teknis server (durasi, resolusi, FPS, kestabilan frame, dan bitrate), analisis kondisi perekaman otomatis secara lokal di browser (jarak framing, pencahayaan, orientasi tubuh kasar, kompleksitas latar belakang, serta visibilitas tangan dan bahu tanpa menyimpan data biometrik identitas), peninjauan oleh kurator BISINDO, serta proses preprocessing apabila disetujui.
Video asli disimpan secara privat dan dapat dihapus setelah hasil preprocessing dan ekspor dataset terverifikasi. Hasil pengolahan berupa rangkaian gambar dan metadata terstruktur non-biometrik dapat disimpan serta digunakan untuk pengembangan dan evaluasi model pengenalan BISINDO dengan akses terbatas kepada pihak yang berwenang.
Saya memberikan persetujuan ini secara sukarela.$consent$
  ) on conflict (version) do update set
    is_active = true,
    min_size_bytes = excluded.min_size_bytes,
    recommended_duration_ms = excluded.recommended_duration_ms,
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
