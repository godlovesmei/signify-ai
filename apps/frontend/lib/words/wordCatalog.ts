import type { AlphabetLetter } from "@/lib/userData";

export const BISINDO_MODE_VALUES = ["alphabet", "words"] as const;
export type BisindoMode = (typeof BISINDO_MODE_VALUES)[number];

export const DEFAULT_WORD_MODEL_VERSION = "temporal-v3-bigru";
/**
 * Supabase Storage object prefix for the 40 curated BISINDO reference MP4 clips
 * (matches public/models/bisindo-words/reference-manifest.json). Kept decoupled
 * from DEFAULT_WORD_MODEL_VERSION so upgrading the ONNX model never 404s video guides.
 */
export const WORD_REFERENCE_VIDEO_VERSION = "temporal-v2";
export const WORD_REFERENCE_BUCKET_ID = "word-reference-videos";

export const BISINDO_WORD_LABELS = [
  "Apa",
  "Apa Kabar",
  "Bagaimana",
  "Baik",
  "Belajar",
  "Berapa",
  "Berdiri",
  "Bingung",
  "Dia",
  "Dimana",
  "Duduk",
  "Halo",
  "Kalian",
  "Kami",
  "Kamu",
  "Kapan",
  "Kemana",
  "Kita",
  "Makan",
  "Mandi",
  "Marah",
  "Melihat",
  "Membaca",
  "Menulis",
  "Mereka",
  "Minum",
  "Pendek",
  "Ramah",
  "Sabar",
  "Saya",
  "Sedih",
  "Selamat Malam",
  "Selamat Pagi",
  "Selamat Siang",
  "Selamat Sore",
  "Senang",
  "Siapa",
  "Terima Kasih",
  "Tidur",
  "Tinggi",
] as const;

export type BisindoWordLabel = (typeof BISINDO_WORD_LABELS)[number];

export type WordCategoryKey =
  | "all"
  | "greetings"
  | "pronouns"
  | "questions"
  | "activities"
  | "traits"
  | "other";

export const WORD_CATEGORY_MAP: Record<
  BisindoWordLabel,
  Exclude<WordCategoryKey, "all" | "other">
> = {
  // Sapaan & Etika (7)
  "Apa Kabar": "greetings",
  Halo: "greetings",
  "Selamat Malam": "greetings",
  "Selamat Pagi": "greetings",
  "Selamat Siang": "greetings",
  "Selamat Sore": "greetings",
  "Terima Kasih": "greetings",

  // Kata Ganti (7)
  Dia: "pronouns",
  Kalian: "pronouns",
  Kami: "pronouns",
  Kamu: "pronouns",
  Kita: "pronouns",
  Mereka: "pronouns",
  Saya: "pronouns",

  // Pertanyaan (7)
  Apa: "questions",
  Bagaimana: "questions",
  Berapa: "questions",
  Dimana: "questions",
  Kapan: "questions",
  Kemana: "questions",
  Siapa: "questions",

  // Aktivitas (10)
  Belajar: "activities",
  Berdiri: "activities",
  Duduk: "activities",
  Makan: "activities",
  Mandi: "activities",
  Melihat: "activities",
  Membaca: "activities",
  Menulis: "activities",
  Minum: "activities",
  Tidur: "activities",

  // Sifat & Perasaan (9)
  Baik: "traits",
  Bingung: "traits",
  Marah: "traits",
  Pendek: "traits",
  Ramah: "traits",
  Sabar: "traits",
  Sedih: "traits",
  Senang: "traits",
  Tinggi: "traits",
};

export const WORD_CATEGORY_ORDER: ReadonlyArray<Exclude<WordCategoryKey, "other">> = [
  "all",
  "greetings",
  "pronouns",
  "questions",
  "activities",
  "traits",
];

export const WORD_SLUG_MAP: Readonly<Record<BisindoWordLabel, string>> = {
  Apa: "apa",
  "Apa Kabar": "apa-kabar",
  Bagaimana: "bagaimana",
  Baik: "baik",
  Belajar: "belajar",
  Berapa: "berapa",
  Berdiri: "berdiri",
  Bingung: "bingung",
  Dia: "dia",
  Dimana: "dimana",
  Duduk: "duduk",
  Halo: "halo",
  Kalian: "kalian",
  Kami: "kami",
  Kamu: "kamu",
  Kapan: "kapan",
  Kemana: "kemana",
  Kita: "kita",
  Makan: "makan",
  Mandi: "mandi",
  Marah: "marah",
  Melihat: "melihat",
  Membaca: "membaca",
  Menulis: "menulis",
  Mereka: "mereka",
  Minum: "minum",
  Pendek: "pendek",
  Ramah: "ramah",
  Sabar: "sabar",
  Saya: "saya",
  Sedih: "sedih",
  "Selamat Malam": "selamat-malam",
  "Selamat Pagi": "selamat-pagi",
  "Selamat Siang": "selamat-siang",
  "Selamat Sore": "selamat-sore",
  Senang: "senang",
  Siapa: "siapa",
  "Terima Kasih": "terima-kasih",
  Tidur: "tidur",
  Tinggi: "tinggi",
};

const SINGLE_LETTER_PATTERN = /^[A-Z]$/;
const SAFE_MODEL_VERSION_PATTERN = /^[a-z0-9._-]+$/;

export function parseBisindoMode(
  raw: string | null | undefined,
  fallback: BisindoMode = "alphabet",
): BisindoMode {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "words" || normalized === "kata") return "words";
  if (normalized === "alphabet" || normalized === "alfabet") return "alphabet";
  return fallback;
}

export function isBisindoWordLabel(value: string): value is BisindoWordLabel {
  return Object.prototype.hasOwnProperty.call(WORD_SLUG_MAP, value);
}

export function categorizeBisindoWord(
  label: string,
): Exclude<WordCategoryKey, "all"> {
  if (isBisindoWordLabel(label)) {
    return WORD_CATEGORY_MAP[label];
  }
  return "other";
}

export function wordLabelToSlug(label: string): string | null {
  if (!isBisindoWordLabel(label)) return null;
  return WORD_SLUG_MAP[label];
}

export function resolveWordLabel(
  raw: string | null | undefined,
  allowedLabels: readonly string[] = BISINDO_WORD_LABELS,
): string | null {
  if (!raw) return null;
  const normalized = raw.trim().replace(/\s+/g, " ").toLowerCase();
  if (!normalized || normalized.length > 80) return null;
  const matched = allowedLabels.find(
    (label) => label.toLowerCase() === normalized,
  );
  return matched ?? null;
}

export function resolveAlphabetLetter(
  raw: string | null | undefined,
): AlphabetLetter | null {
  if (!raw) return null;
  const normalized = raw.trim().toUpperCase();
  if (!SINGLE_LETTER_PATTERN.test(normalized)) return null;
  return normalized as AlphabetLetter;
}

function normalizeSafeBaseUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;

  // Permit safe relative paths (e.g. /kata) without protocol-relative or traversal segments.
  if (trimmed.startsWith("/")) {
    if (
      trimmed.startsWith("//") ||
      trimmed.includes("\\") ||
      trimmed.includes("..") ||
      /[\u0000-\u001f\u007f]/.test(trimmed)
    ) {
      return null;
    }
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === "https:";
    const isLocalHttp =
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost");
    if (!isHttps && !isLocalHttp) return null;
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function getWordReferenceVideoUrl(
  label: string,
  options: {
    modelVersion?: string;
    supabaseUrl?: string;
    mediaBaseUrl?: string;
  } = {},
): string | null {
  const slug = wordLabelToSlug(label);
  if (!slug) return null;

  const overrideBase = normalizeSafeBaseUrl(
    options.mediaBaseUrl ?? process.env.NEXT_PUBLIC_WORD_REFERENCE_MEDIA_BASE_URL,
  );
  if (overrideBase) {
    return `${overrideBase}/${slug}.mp4`;
  }

  const supabaseBase = normalizeSafeBaseUrl(
    options.supabaseUrl ?? process.env.NEXT_PUBLIC_SUPABASE_URL,
  );
  if (!supabaseBase) return null;

  const modelVersion = (
    options.modelVersion ?? WORD_REFERENCE_VIDEO_VERSION
  ).trim();
  if (!SAFE_MODEL_VERSION_PATTERN.test(modelVersion)) return null;

  return `${supabaseBase}/storage/v1/object/public/${WORD_REFERENCE_BUCKET_ID}/${modelVersion}/${slug}.mp4`;
}
