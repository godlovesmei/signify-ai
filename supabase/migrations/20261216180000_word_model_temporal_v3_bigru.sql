-- Seed temporal-v3-bigru (locked 2-fold CV winner, bigru_attn) into public.word_model_versions.
-- Keeps temporal-v2 intact so existing history rows and word-reference-videos/temporal-v2/*.mp4 remain valid.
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
  'temporal-v3-bigru',
  'b3172ebec2eb5d207b2c818f499feada3a85a59eb6258a602480ad8654a22ac5',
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
  'validated'
)
on conflict (model_version) do nothing;

notify pgrst, 'reload schema';
commit;
