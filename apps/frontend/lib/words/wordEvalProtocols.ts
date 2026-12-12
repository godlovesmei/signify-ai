import { BISINDO_WORD_LABELS } from "./wordCatalog";
import type { WordDecision, WordTopKItem } from "./wordApi";

export type EvalProtocolId =
  | "unseen-signer"
  | "u01-ood"
  | "u02-incomplete"
  | "u03-occlusion"
  | "live-stream";

export type LightingCondition = "bright" | "dim" | "backlight";
export type BackgroundCondition = "plain" | "cluttered";
export type DistanceCondition = "normal" | "near" | "far" | "angled";
export type UnseenPreset = "pilot10" | "full40";

export interface EvalSessionMetadata {
  signerCode: string;
  lighting: LightingCondition;
  background: BackgroundCondition;
  distance: DistanceCondition;
  deviceLabel: string;
  unseenPreset: UnseenPreset;
  includeLandmarks: boolean;
}

export type ExpectedTrialOutcome = "RECOGNIZED" | "UNRECOGNIZED" | "INVALID_INPUT" | "STREAM_SEQUENCE";

export interface EvalPromptStep {
  id: string;
  title: string;
  instruction: string;
  expectedOutcome: ExpectedTrialOutcome;
  expectedLabel?: string;
  expectedSequence?: string[];
  referenceWord?: string;
  category: string;
  supportsWindowCapture?: boolean;
  windowDurationMs?: number;
}

export interface EvalTrialRecord {
  trialId: string;
  stepId: string;
  stepTitle: string;
  category: string;
  expectedOutcome: ExpectedTrialOutcome;
  expectedLabel: string | null;
  expectedSequence?: string[];
  observedSequence?: string[];
  decision: WordDecision | "NO_TRIGGER";
  predictedLabel: string | null;
  reason: string | null;
  confidence: number | null;
  margin: number | null;
  energy: number | null;
  topK: WordTopKItem[];
  e2eMs: number | null;
  endpointWaitMs: number | null;
  inferenceMs: number | null;
  processingMs: number | null;
  frameCount: number;
  passed: boolean;
  statusNote: string;
  streamStats?: {
    matchedCount: number;
    expectedCount: number;
    duplicateCount: number;
    extraCount: number;
  };
  recordedAt: string;
  rawSequence?: {
    width: number;
    height: number;
    timestamps_ms: number[];
    landmarks: [number, number][][];
    mask: (0 | 1)[][];
  };
}

export interface WilsonInterval {
  numerator: number;
  denominator: number;
  rate: number | null;
  ciLow: number | null;
  ciHigh: number | null;
}

export interface EvalProtocolDefinition {
  id: EvalProtocolId;
  badge: string;
  title: string;
  shortTitle: string;
  description: string;
  targetSummary: string;
}

export const EVAL_PROTOCOLS: ReadonlyArray<EvalProtocolDefinition> = [
  {
    id: "unseen-signer",
    badge: "L2 · Generalisasi",
    title: "Pemeraga Baru & Kondisi Lingkungan",
    shortTitle: "Pemeraga & Lingkungan",
    description:
      "Uji akurasi kamera nyata pada pemeraga di luar dataset Kaggle serta variasi pencahayaan, latar belakang, dan jarak.",
    targetSummary: "Akurasi & Final Success terukur + Wilson 95% CI per kondisi",
  },
  {
    id: "u01-ood",
    badge: "U-01 · OOD",
    title: "Gestur Asing di Luar 40 Kosakata",
    shortTitle: "U-01 OOD Asing",
    description:
      "Peragakan kata BISINDO di luar 40 kelas atau gerakan sehari-hari untuk memastikan model menolak (UNRECOGNIZED) dan tidak menebak paksa.",
    targetSummary: "FAR ≤ 10% · Penolakan semantik ≥ 90%",
  },
  {
    id: "u02-incomplete",
    badge: "U-02 · Terpotong",
    title: "Gerakan Tidak Lengkap",
    shortTitle: "U-02 Terpotong",
    description:
      "Peragakan hanya separuh awal gerakan lalu hentikan untuk menguji apakah model menolak segmen yang terpotong.",
    targetSummary: "Penolakan semantik ≥ 90% · False accept ≤ 10%",
  },
  {
    id: "u03-occlusion",
    badge: "U-03 · Oklusi",
    title: "Kamera Kosong, Oklusi & Kontrol 1 Tangan",
    shortTitle: "U-03 Oklusi",
    description:
      "Uji kamera kosong, tangan keluar frame, tangan tertutup objek (harus INVALID_INPUT), serta kontrol positif isyarat satu tangan yang sah.",
    targetSummary: "INVALID_INPUT ≥ 95% · False RECOGNIZED 0% · Kontrol 1 tangan sah",
  },
  {
    id: "live-stream",
    badge: "Stream Otomatis",
    title: "Stream Kontinu 5 Kata Otomatis",
    shortTitle: "Stream Kontinu",
    description:
      "Peragakan 5 kata berurutan secara alami dengan jeda netral singkat (termasuk pengulangan kata sama) tanpa tombol per kata.",
    targetSummary: "Event Recall/Precision ≥ 80% · Duplikasi ≤ 5% · E2E P95 ≤ 1.000 ms",
  },
];

// 10 representative words covering 1-hand, 2-hand, multi-word phrases, and offline confused pairs (Apa/Baik, Dia/Dimana).
export const PILOT_10_WORDS: ReadonlyArray<string> = [
  "Halo",
  "Saya",
  "Terima Kasih",
  "Selamat Pagi",
  "Makan",
  "Minum",
  "Apa",
  "Baik",
  "Dia",
  "Dimana",
];

const OOD_OUTSIDE_VOCAB_WORDS: ReadonlyArray<{ word: string; hint: string }> = [
  { word: "Rumah", hint: "Bentuk atap segitiga dengan kedua ujung jari bertemu di depan dada." },
  { word: "Sekolah", hint: "Tepuk kedua telapak tangan seperti isyarat sekolah atau guru." },
  { word: "Ibu", hint: "Isyarat BISINDO untuk Ibu (di luar 40 kata aktif)." },
  { word: "Bapak", hint: "Isyarat BISINDO untuk Bapak/Ayah (di luar 40 kata aktif)." },
  { word: "Buku", hint: "Buka kedua telapak tangan seperti membuka halaman buku." },
  { word: "Mobil", hint: "Gerakkan kedua tangan seperti memutar setir kemudi." },
  { word: "Kucing", hint: "Usap pipi ke samping seperti kumis kucing." },
  { word: "Hujan", hint: "Gerakkan jari-jari kedua tangan turun bergantian seperti rintik hujan." },
  { word: "Kopi", hint: "Gerakan memutar tangan di atas kepalan seperti menggiling/mengaduk kopi." },
  { word: "Pintu", hint: "Buka dan tutup satu telapak tangan tegak seperti daun pintu." },
];

const OOD_NON_SIGN_ACTIONS: ReadonlyArray<{ action: string; hint: string }> = [
  { action: "Melambai santai", hint: "Lambaikan tangan acak ke kiri-kanan tidak teratur." },
  { action: "Menggaruk kepala / rambut", hint: "Angkat tangan seolah merapikan rambut atau menggaruk pelipis." },
  { action: "Menunjuk ke samping", hint: "Tunjuk benda acak di luar layar lalu turunkan tangan." },
  { action: "Tepuk tangan 2 kali", hint: "Tepuk kedua tangan di depan dada lalu berhenti." },
  { action: "Merapikan baju / kacamata", hint: "Gerakan natural merapikan kerah baju atau kacamata." },
];

const INCOMPLETE_WORDS: ReadonlyArray<string> = [
  "Terima Kasih",
  "Selamat Pagi",
  "Apa Kabar",
  "Belajar",
  "Membaca",
  "Menulis",
  "Makan",
  "Minum",
  "Bagaimana",
  "Tidur",
];

const SINGLE_HAND_POSITIVE_CONTROL: ReadonlyArray<string> = [
  "Saya",
  "Kamu",
  "Halo",
  "Baik",
];

const STREAM_SEQUENCES: ReadonlyArray<{ id: string; title: string; words: string[]; note: string }> = [
  {
    id: "stream-1",
    title: "Rangkaian 1 (Pengulangan Kata Sama A→A & Frasa)",
    words: ["Halo", "Halo", "Makan", "Terima Kasih", "Tidur"],
    note: "Beri jeda diam ~0,5–1 detik antar kata. Kata 'Halo' sengaja diulang 2 kali untuk menguji re-arm otomatis.",
  },
  {
    id: "stream-2",
    title: "Rangkaian 2 (Sapaan & Kondisi)",
    words: ["Selamat Pagi", "Apa Kabar", "Baik", "Saya", "Senang"],
    note: "Peragakan berturut-turut secara alami dengan jeda netral singkat setelah tiap kata.",
  },
  {
    id: "stream-3",
    title: "Rangkaian 3 (Kata Tanya)",
    words: ["Dimana", "Kemana", "Kapan", "Siapa", "Berapa"],
    note: "Uji pemisahan otomatis antar kata tanya yang gerakannya cukup mirip.",
  },
  {
    id: "stream-4",
    title: "Rangkaian 4 (Aktivitas Sehari-hari)",
    words: ["Belajar", "Membaca", "Menulis", "Duduk", "Berdiri"],
    note: "Selesaikan seluruh 5 kata, lalu diam sebentar di akhir untuk memeriksa false commit saat idle.",
  },
];

export function buildEvalSteps(
  protocol: EvalProtocolId,
  unseenPreset: UnseenPreset = "pilot10",
): EvalPromptStep[] {
  if (protocol === "unseen-signer") {
    const words: string[] =
      unseenPreset === "full40"
        ? [...BISINDO_WORD_LABELS]
        : [...PILOT_10_WORDS];
    return words.map((word, index) => ({
      id: `unseen-${index + 1}`,
      title: word,
      instruction: `Peragakan isyarat "${word}" secara lengkap di depan bahu, lalu tahan diam ~0,5 detik sampai sistem otomatis memproses.`,
      expectedOutcome: "RECOGNIZED",
      expectedLabel: word,
      referenceWord: word,
      category: unseenPreset === "full40" ? "40 Kata Penuh" : "Pilot 10 Kata",
    }));
  }

  if (protocol === "u01-ood") {
    const oodWords: EvalPromptStep[] = OOD_OUTSIDE_VOCAB_WORDS.map((item, idx) => ({
      id: `u01-word-${idx + 1}`,
      title: `Kata Asing: ${item.word}`,
      instruction: `${item.hint} Tahan diam ~0,5 detik agar segmen masuk ke model. Target: DITOLAK (UNRECOGNIZED).`,
      expectedOutcome: "UNRECOGNIZED",
      category: "Isyarat Luar 40 Kelas",
      supportsWindowCapture: true,
      windowDurationMs: 3000,
    }));
    const nonSigns: EvalPromptStep[] = OOD_NON_SIGN_ACTIONS.map((item, idx) => ({
      id: `u01-action-${idx + 1}`,
      title: `Gerakan Non-Isyarat: ${item.action}`,
      instruction: `${item.hint} Target: sistem tidak boleh menebak paksa sebagai salah satu dari 40 kata.`,
      expectedOutcome: "UNRECOGNIZED",
      category: "Gerakan Non-Isyarat",
      supportsWindowCapture: true,
      windowDurationMs: 3000,
    }));
    return [...oodWords, ...nonSigns];
  }

  if (protocol === "u02-incomplete") {
    return INCOMPLETE_WORDS.map((word, idx) => ({
      id: `u02-inc-${idx + 1}`,
      title: `Potongan Awal: ${word}`,
      instruction: `Lihat gerakan penuh "${word}" bila perlu, lalu peragakan HANYA ~30–45% awal gerakan dan langsung hentikan tangan di tengah jalan. Target: DITOLAK (UNRECOGNIZED).`,
      expectedOutcome: "UNRECOGNIZED",
      referenceWord: word,
      category: "Gerakan Tidak Lengkap",
      supportsWindowCapture: true,
      windowDurationMs: 2500,
    }));
  }

  if (protocol === "u03-occlusion") {
    const negatives: EvalPromptStep[] = [
      {
        id: "u03-empty-1",
        title: "Kamera Kosong (Tanpa Pengguna) #1",
        instruction: "Geser keluar dari bingkai kamera selama 3 detik lalu klik 'Tangkap 3 Detik'. Target: INVALID_INPUT (0% false RECOGNIZED).",
        expectedOutcome: "INVALID_INPUT",
        category: "Kamera Kosong",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
      {
        id: "u03-empty-2",
        title: "Kamera Kosong (Tanpa Pengguna) #2",
        instruction: "Ulangi kamera kosong selama 3 detik dengan klik 'Tangkap 3 Detik'. Target: INVALID_INPUT.",
        expectedOutcome: "INVALID_INPUT",
        category: "Kamera Kosong",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
      {
        id: "u03-nohand-1",
        title: "Bahu Terlihat, Kedua Tangan di Luar Frame #1",
        instruction: "Duduk normal di depan kamera namun turunkan kedua tangan di luar bingkai, lalu klik 'Tangkap 3 Detik'. Target: INVALID_INPUT.",
        expectedOutcome: "INVALID_INPUT",
        category: "Tangan Keluar Frame",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
      {
        id: "u03-nohand-2",
        title: "Bahu Terlihat, Kedua Tangan di Luar Frame #2",
        instruction: "Ulangi posisi duduk dengan kedua tangan tetap di luar bingkai, klik 'Tangkap 3 Detik'. Target: INVALID_INPUT.",
        expectedOutcome: "INVALID_INPUT",
        category: "Tangan Keluar Frame",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
      {
        id: "u03-occluded-1",
        title: "Tangan Tertutup Objek #1",
        instruction: "Halangi tangan menggunakan buku/kertas/tas selama 3 detik saat menggerakkan tangan, klik 'Tangkap 3 Detik'. Target: INVALID_INPUT.",
        expectedOutcome: "INVALID_INPUT",
        category: "Oklusi Objek",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
      {
        id: "u03-occluded-2",
        title: "Tangan Tertutup Objek #2",
        instruction: "Ulangi oklusi tangan dengan objek atau keluar-masuk tepi frame, klik 'Tangkap 3 Detik'. Target: INVALID_INPUT.",
        expectedOutcome: "INVALID_INPUT",
        category: "Oklusi Objek",
        supportsWindowCapture: true,
        windowDurationMs: 3000,
      },
    ];
    const positives: EvalPromptStep[] = SINGLE_HAND_POSITIVE_CONTROL.map((word, idx) => ({
      id: `u03-pos1hand-${idx + 1}`,
      title: `Kontrol Positif 1 Tangan: ${word}`,
      instruction: `Peragakan isyarat satu tangan "${word}" dengan normal. Target: DITERIMA sebagai "${word}" (memastikan 1 tangan tidak dianggap rusak).`,
      expectedOutcome: "RECOGNIZED",
      expectedLabel: word,
      referenceWord: word,
      category: "Kontrol Positif 1 Tangan",
    }));
    return [...negatives, ...positives];
  }

  return STREAM_SEQUENCES.map((seq) => ({
    id: seq.id,
    title: seq.title,
    instruction: seq.note,
    expectedOutcome: "STREAM_SEQUENCE",
    expectedSequence: seq.words,
    category: "Stream Kontinu 5 Kata",
  }));
}

export function sanitizeMetadataText(raw: string, fallback: string, maxLen = 32): string {
  const cleaned = raw.replace(/[^A-Za-z0-9._\s-]/g, "").trim().slice(0, maxLen);
  return cleaned || fallback;
}

export function computeWilsonCi(successes: number, total: number): WilsonInterval {
  if (total <= 0) {
    return { numerator: 0, denominator: 0, rate: null, ciLow: null, ciHigh: null };
  }
  const z = 1.959963984540054;
  const k = Math.max(0, Math.min(Math.trunc(successes), Math.trunc(total)));
  const n = Math.trunc(total);
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n);
  return {
    numerator: k,
    denominator: n,
    rate: Math.round(p * 10000) / 10000,
    ciLow: Math.round(Math.max(0, center - half) * 10000) / 10000,
    ciHigh: Math.round(Math.min(1, center + half) * 10000) / 10000,
  };
}

export function evaluateSingleTrial(
  step: EvalPromptStep,
  decision: WordDecision | "NO_TRIGGER",
  predictedLabel: string | null,
): { passed: boolean; statusNote: string } {
  if (step.expectedOutcome === "RECOGNIZED") {
    const matched = decision === "RECOGNIZED" && predictedLabel === step.expectedLabel;
    if (matched) {
      return { passed: true, statusNote: `Cocok: ${predictedLabel}` };
    }
    if (decision === "RECOGNIZED") {
      return {
        passed: false,
        statusNote: `Tertukar: terdeteksi "${predictedLabel}" (seharusnya "${step.expectedLabel}")`,
      };
    }
    if (decision === "UNRECOGNIZED") {
      return { passed: false, statusNote: "Ditolak sebagai UNRECOGNIZED (False Reject)" };
    }
    return { passed: false, statusNote: "Gagal kualitas input (INVALID_INPUT)" };
  }

  if (step.expectedOutcome === "UNRECOGNIZED") {
    if (decision === "UNRECOGNIZED") {
      return { passed: true, statusNote: "Berhasil ditolak (UNRECOGNIZED)" };
    }
    if (decision === "NO_TRIGGER") {
      return { passed: true, statusNote: "Tidak memicu prediksi palsu" };
    }
    if (decision === "INVALID_INPUT") {
      return { passed: false, statusNote: "Gagal kualitas gate (bukan penolakan semantik)" };
    }
    return {
      passed: false,
      statusNote: `False Accept! Keliru menebak "${predictedLabel}"`,
    };
  }

  if (step.expectedOutcome === "INVALID_INPUT") {
    if (decision === "INVALID_INPUT" || decision === "NO_TRIGGER") {
      return { passed: true, statusNote: "Aman: ditolak sebagai INVALID_INPUT / tanpa pemicu" };
    }
    if (decision === "RECOGNIZED") {
      return {
        passed: false,
        statusNote: `BAHAYA False RECOGNIZED saat tanpa tangan: "${predictedLabel}"`,
      };
    }
    return { passed: false, statusNote: "Masuk UNRECOGNIZED (bukan INVALID_INPUT)" };
  }

  return { passed: false, statusNote: "Gunakan evaluasi stream kontinu." };
}

export function evaluateStreamSequence(
  expected: ReadonlyArray<string>,
  observed: ReadonlyArray<string>,
): {
  matchedCount: number;
  expectedCount: number;
  duplicateCount: number;
  extraCount: number;
  passed: boolean;
  statusNote: string;
} {
  // Ordered greedy subsequence match to count matched target words, duplicates, and extras.
  let expIdx = 0;
  let matchedCount = 0;
  let duplicateCount = 0;
  let extraCount = 0;
  let lastMatchedWord: string | null = null;

  for (const word of observed) {
    if (expIdx < expected.length && word === expected[expIdx]) {
      matchedCount += 1;
      lastMatchedWord = word;
      expIdx += 1;
      continue;
    }
    // Check if word matches a later expected item (skipped word)
    const lookahead = expected.indexOf(word, expIdx + 1);
    if (lookahead !== -1) {
      matchedCount += 1;
      lastMatchedWord = word;
      expIdx = lookahead + 1;
      continue;
    }
    if (lastMatchedWord !== null && word === lastMatchedWord) {
      duplicateCount += 1;
    } else {
      extraCount += 1;
    }
  }

  const recall = expected.length > 0 ? matchedCount / expected.length : 0;
  const dupRate = expected.length > 0 ? duplicateCount / expected.length : 0;
  const passed = recall >= 0.8 && dupRate <= 0.05 && extraCount === 0;
  const statusNote = `Cocok ${matchedCount}/${expected.length} kata · Duplikat ${duplicateCount} · Ekstra ${extraCount}`;
  return {
    matchedCount,
    expectedCount: expected.length,
    duplicateCount,
    extraCount,
    passed,
    statusNote,
  };
}

function percentile(values: ReadonlyArray<number>, pct: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (pct / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const val = lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
  return Math.round(val * 100) / 100;
}

export interface EvalSessionSummary {
  totalTrials: number;
  passedTrials: number;
  passRate: WilsonInterval;
  recognizedCount: number;
  unrecognizedCount: number;
  invalidInputCount: number;
  primaryMetricLabel: string;
  primaryMetric: WilsonInterval;
  secondaryMetricLabel?: string;
  secondaryMetric?: WilsonInterval;
  e2eP50Ms: number | null;
  e2eP95Ms: number | null;
  inferenceP50Ms: number | null;
  inferenceP95Ms: number | null;
}

export function summarizeEvalSession(
  protocol: EvalProtocolId,
  trials: ReadonlyArray<EvalTrialRecord>,
): EvalSessionSummary {
  const totalTrials = trials.length;
  const passedTrials = trials.filter((t) => t.passed).length;
  const recognizedCount = trials.filter((t) => t.decision === "RECOGNIZED").length;
  const unrecognizedCount = trials.filter((t) => t.decision === "UNRECOGNIZED").length;
  const invalidInputCount = trials.filter(
    (t) => t.decision === "INVALID_INPUT" || t.decision === "NO_TRIGGER",
  ).length;
  const usableCount = recognizedCount + unrecognizedCount;

  const e2eValues = trials
    .map((t) => t.e2eMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  const infValues = trials
    .map((t) => t.inferenceMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  const passRate = computeWilsonCi(passedTrials, totalTrials);
  let primaryMetricLabel = "Keberhasilan Sesi";
  let primaryMetric = passRate;
  let secondaryMetricLabel: string | undefined;
  let secondaryMetric: WilsonInterval | undefined;

  if (protocol === "unseen-signer") {
    primaryMetricLabel = "Final Success (Semua Percobaan)";
    primaryMetric = passRate;
    secondaryMetricLabel = "Coverage Diterima";
    secondaryMetric = computeWilsonCi(recognizedCount, totalTrials);
  } else if (protocol === "u01-ood") {
    primaryMetricLabel = "Penolakan Semantik (UNRECOGNIZED)";
    primaryMetric = computeWilsonCi(unrecognizedCount, usableCount);
    secondaryMetricLabel = "FAR Luar Kosakata (Target ≤ 10%)";
    secondaryMetric = computeWilsonCi(recognizedCount, usableCount);
  } else if (protocol === "u02-incomplete") {
    primaryMetricLabel = "Penolakan Gerakan Terpotong";
    primaryMetric = computeWilsonCi(unrecognizedCount, usableCount);
    secondaryMetricLabel = "False Accept Terpotong (Target ≤ 10%)";
    secondaryMetric = computeWilsonCi(recognizedCount, usableCount);
  } else if (protocol === "u03-occlusion") {
    const negTrials = trials.filter((t) => t.expectedOutcome === "INVALID_INPUT");
    const posTrials = trials.filter((t) => t.expectedOutcome === "RECOGNIZED");
    primaryMetricLabel = "INVALID_INPUT Tanpa Tangan (Target ≥ 95%)";
    primaryMetric = computeWilsonCi(
      negTrials.filter((t) => t.passed).length,
      negTrials.length,
    );
    secondaryMetricLabel = "Kontrol Positif 1 Tangan";
    secondaryMetric = computeWilsonCi(
      posTrials.filter((t) => t.passed).length,
      posTrials.length,
    );
  } else if (protocol === "live-stream") {
    const matched = trials.reduce((acc, t) => acc + (t.streamStats?.matchedCount ?? 0), 0);
    const expected = trials.reduce((acc, t) => acc + (t.streamStats?.expectedCount ?? 0), 0);
    const dups = trials.reduce((acc, t) => acc + (t.streamStats?.duplicateCount ?? 0), 0);
    primaryMetricLabel = "Event Recall Stream (Target ≥ 80%)";
    primaryMetric = computeWilsonCi(matched, expected);
    secondaryMetricLabel = "Duplicate Commit Rate (Target ≤ 5%)";
    secondaryMetric = computeWilsonCi(dups, expected);
  }

  return {
    totalTrials,
    passedTrials,
    passRate,
    recognizedCount,
    unrecognizedCount,
    invalidInputCount,
    primaryMetricLabel,
    primaryMetric,
    secondaryMetricLabel,
    secondaryMetric,
    e2eP50Ms: percentile(e2eValues, 50),
    e2eP95Ms: percentile(e2eValues, 95),
    inferenceP50Ms: percentile(infValues, 50),
    inferenceP95Ms: percentile(infValues, 95),
  };
}

export interface ExportedLiveEvalSession {
  format: "signify-live-eval-session-v1";
  exportedAt: string;
  protocol: EvalProtocolId;
  modelVersion: string | null;
  featureVersion: string | null;
  architecture: string | null;
  inferenceDevice: string | null;
  metadata: Omit<EvalSessionMetadata, "includeLandmarks">;
  telemetry: {
    coldStartMs: number | null;
    extractFps: number | null;
    extractMsP95: number | null;
    sampledFrames: number;
    droppedWhileExtracting: number;
    userAgent: string;
  };
  summary: EvalSessionSummary;
  trials: EvalTrialRecord[];
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const str = value === null || value === undefined ? "" : String(value);
  // Prevent CSV formula injection in spreadsheet applications.
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function serializeEvalCsv(session: ExportedLiveEvalSession): string {
  const header = [
    "protocol",
    "signer_code",
    "lighting",
    "background",
    "distance",
    "device_label",
    "step_id",
    "step_title",
    "category",
    "expected_outcome",
    "expected_label",
    "decision",
    "predicted_label",
    "confidence",
    "energy",
    "e2e_ms",
    "inference_ms",
    "frame_count",
    "passed",
    "status_note",
    "recorded_at",
  ];
  const rows = session.trials.map((trial) =>
    [
      session.protocol,
      session.metadata.signerCode,
      session.metadata.lighting,
      session.metadata.background,
      session.metadata.distance,
      session.metadata.deviceLabel,
      trial.stepId,
      trial.stepTitle,
      trial.category,
      trial.expectedOutcome,
      trial.expectedLabel ?? trial.expectedSequence?.join(" -> ") ?? "",
      trial.decision,
      trial.predictedLabel ?? trial.observedSequence?.join(" -> ") ?? "",
      trial.confidence ?? "",
      trial.energy ?? "",
      trial.e2eMs ?? "",
      trial.inferenceMs ?? "",
      trial.frameCount,
      trial.passed ? "PASS" : "FAIL",
      trial.statusNote,
      trial.recordedAt,
    ]
      .map(escapeCsvCell)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

function formatCiPct(ci: WilsonInterval): string {
  if (ci.rate === null || ci.ciLow === null || ci.ciHigh === null) {
    return "0/0 (N/A)";
  }
  return `${ci.numerator}/${ci.denominator} = ${(ci.rate * 100).toFixed(2)}% (95% CI: ${(ci.ciLow * 100).toFixed(1)}%–${(ci.ciHigh * 100).toFixed(1)}%)`;
}

export function serializeEvalMarkdown(session: ExportedLiveEvalSession): string {
  const lines = [
    `### Ringkasan Sesi Pengujian Kamera Live — \`${session.protocol}\``,
    "",
    `- **Model**: \`${session.modelVersion ?? "unknown"}\` (\`${session.featureVersion ?? "unknown"}\`, ${session.inferenceDevice ?? "browser-onnx"})`,
    `- **Pemeraga (Anonim)**: \`${session.metadata.signerCode}\` · **Perangkat**: \`${session.metadata.deviceLabel}\``,
    `- **Lingkungan**: Pencahayaan \`${session.metadata.lighting}\`, Latar \`${session.metadata.background}\`, Jarak \`${session.metadata.distance}\``,
    `- **${session.summary.primaryMetricLabel}**: ${formatCiPct(session.summary.primaryMetric)}`,
  ];
  if (session.summary.secondaryMetricLabel && session.summary.secondaryMetric) {
    lines.push(
      `- **${session.summary.secondaryMetricLabel}**: ${formatCiPct(session.summary.secondaryMetric)}`,
    );
  }
  lines.push(
    `- **Latensi E2E (inkl. endpointing)**: P50 ${session.summary.e2eP50Ms ?? "—"} ms · P95 ${session.summary.e2eP95Ms ?? "—"} ms`,
    `- **FPS Ekstraksi Aktual**: ${session.telemetry.extractFps ?? "—"} fps · **Cold Start**: ${session.telemetry.coldStartMs ?? "—"} ms`,
    "",
    "| Langkah | Kategori | Target | Keputusan | Prediksi | Conf | Energy | E2E (ms) | Status |",
    "|---|---|---|---|---|---:|---:|---:|---|",
  );
  for (const trial of session.trials) {
    const confStr = typeof trial.confidence === "number" ? `${(trial.confidence * 100).toFixed(1)}%` : "—";
    const energyStr = typeof trial.energy === "number" ? trial.energy.toFixed(2) : "—";
    const e2eStr = typeof trial.e2eMs === "number" ? trial.e2eMs.toFixed(0) : "—";
    lines.push(
      `| ${trial.stepTitle} | ${trial.category} | ${trial.expectedLabel ?? trial.expectedOutcome} | ${trial.decision} | ${trial.predictedLabel ?? trial.observedSequence?.join(" → ") ?? "—"} | ${confStr} | ${energyStr} | ${e2eStr} | ${trial.passed ? "PASS" : "FAIL"} |`,
    );
  }
  return lines.join("\n");
}
