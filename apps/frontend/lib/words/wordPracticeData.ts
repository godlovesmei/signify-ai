import { createSerializedQueue } from "@/lib/serializedQueue";
import { executeSupabaseRequest } from "@/lib/supabaseRequest";
import {
  BISINDO_WORD_LABELS,
  DEFAULT_WORD_MODEL_VERSION,
} from "@/lib/words/wordCatalog";
import { createClient } from "@/utils/supabase/client";

export type WordPracticeOutcome =
  | "matched"
  | "mismatched"
  | "unrecognized"
  | "skipped";

export type WordPracticeSource =
  | "practice_page"
  | "reference_shortcut"
  | "vocab_shortcut";

export interface WordPracticeItemStats {
  attempts: number;
  correct: number;
}

export interface WordPracticeStats {
  totalAttempts: number;
  correctAttempts: number;
  currentStreak: number;
  bestStreak: number;
  lastPlayedAt: string | null;
  byWord: Record<string, WordPracticeItemStats>;
}

export interface WordPracticeAttemptInput {
  id: string;
  word: string;
  correct: boolean;
  outcome: WordPracticeOutcome;
  predictedLabel?: string | null;
  confidence?: number | null;
  modelVersion?: string;
  attemptedAt: string;
  source?: WordPracticeSource;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function resolveWordPracticeSource(
  fromParam: string | null | undefined,
): WordPracticeSource {
  const normalized = fromParam?.trim().toLowerCase();
  if (normalized === "reference") return "reference_shortcut";
  if (normalized === "vocab") return "vocab_shortcut";
  return "practice_page";
}

async function readExpectedUserId(): Promise<string | null> {
  try {
    const { data, error } = await createClient().auth.getSession();
    if (error) return null;
    return data.session?.user.id ?? null;
  } catch {
    return null;
  }
}

function requireExpectedUserId(userId: string | null): string {
  if (!userId) {
    throw new Error("Authentication required before saving word practice data.");
  }
  return userId;
}

export function createDefaultWordPracticeStats(
  labels: readonly string[] = BISINDO_WORD_LABELS,
): WordPracticeStats {
  const byWord: Record<string, WordPracticeItemStats> = {};
  for (const label of labels) {
    byWord[label] = { attempts: 0, correct: 0 };
  }

  return {
    totalAttempts: 0,
    correctAttempts: 0,
    currentStreak: 0,
    bestStreak: 0,
    lastPlayedAt: null,
    byWord,
  };
}

export function normalizeWordPracticeStats(
  raw: unknown,
  labels: readonly string[] = BISINDO_WORD_LABELS,
): WordPracticeStats {
  const fallback = createDefaultWordPracticeStats(labels);
  const value = asRecord(raw);
  if (!value) return fallback;

  const rawByWord = asRecord(value.byWord);
  const byWord: Record<string, WordPracticeItemStats> = { ...fallback.byWord };
  for (const label of labels) {
    const item = asRecord(rawByWord?.[label]);
    if (!item) continue;
    const attempts = Math.max(0, Math.trunc(finiteNumber(item.attempts)));
    const correct = Math.min(
      attempts,
      Math.max(0, Math.trunc(finiteNumber(item.correct))),
    );
    byWord[label] = { attempts, correct };
  }

  const totalAttempts = Math.max(
    0,
    Math.trunc(finiteNumber(value.totalAttempts)),
  );
  const correctAttempts = Math.min(
    totalAttempts,
    Math.max(0, Math.trunc(finiteNumber(value.correctAttempts))),
  );
  const currentStreak = Math.max(
    0,
    Math.trunc(finiteNumber(value.currentStreak)),
  );
  const bestStreak = Math.max(
    currentStreak,
    Math.trunc(finiteNumber(value.bestStreak)),
  );

  return {
    totalAttempts,
    correctAttempts,
    currentStreak,
    bestStreak,
    lastPlayedAt:
      typeof value.lastPlayedAt === "string" ? value.lastPlayedAt : null,
    byWord,
  };
}

export function applyWordPracticeAttempt(
  current: WordPracticeStats,
  attempt: Pick<WordPracticeAttemptInput, "word" | "correct" | "attemptedAt">,
): WordPracticeStats {
  const previous = current.byWord[attempt.word] ?? { attempts: 0, correct: 0 };
  const currentStreak = attempt.correct ? current.currentStreak + 1 : 0;

  return {
    totalAttempts: current.totalAttempts + 1,
    correctAttempts: current.correctAttempts + (attempt.correct ? 1 : 0),
    currentStreak,
    bestStreak: Math.max(current.bestStreak, currentStreak),
    lastPlayedAt: attempt.attemptedAt,
    byWord: {
      ...current.byWord,
      [attempt.word]: {
        attempts: previous.attempts + 1,
        correct: previous.correct + (attempt.correct ? 1 : 0),
      },
    },
  };
}

export function pickAdaptiveWord(
  stats: WordPracticeStats,
  pool: readonly string[] = BISINDO_WORD_LABELS,
  exclude?: string | null,
  randomFn: () => number = Math.random,
): string {
  const candidates = pool.length > 0 ? pool : BISINDO_WORD_LABELS;
  const ranked = [...candidates].sort((a, b) => {
    const aStats = stats.byWord[a] ?? { attempts: 0, correct: 0 };
    const bStats = stats.byWord[b] ?? { attempts: 0, correct: 0 };
    if (aStats.attempts === 0 && bStats.attempts > 0) return -1;
    if (bStats.attempts === 0 && aStats.attempts > 0) return 1;
    const aAcc = aStats.attempts === 0 ? 0 : aStats.correct / aStats.attempts;
    const bAcc = bStats.attempts === 0 ? 0 : bStats.correct / bStats.attempts;
    if (aAcc !== bAcc) return aAcc - bAcc;
    if (aStats.attempts !== bStats.attempts) {
      return aStats.attempts - bStats.attempts;
    }
    return a.localeCompare(b);
  });

  const shortlist = ranked.slice(0, 6).filter((item) => item !== exclude);
  const pickFrom =
    shortlist.length > 0
      ? shortlist
      : candidates.filter((item) => item !== exclude);
  const activePool = pickFrom.length > 0 ? pickFrom : candidates;
  const index = Math.min(
    activePool.length - 1,
    Math.max(0, Math.floor(randomFn() * activePool.length)),
  );
  return activePool[index] ?? BISINDO_WORD_LABELS[0];
}

export async function getWordPracticeStats(
  options: {
    modelVersion?: string;
    labels?: readonly string[];
  } = {},
): Promise<WordPracticeStats> {
  const modelVersion = options.modelVersion ?? DEFAULT_WORD_MODEL_VERSION;
  const labels = options.labels ?? BISINDO_WORD_LABELS;
  const supabase = createClient();
  const raw = await executeSupabaseRequest(() =>
    supabase.rpc("get_word_practice_stats", {
      p_model_version: modelVersion,
    }),
  );
  return normalizeWordPracticeStats(raw, labels);
}

const wordPracticeWriteQueue = createSerializedQueue();

export function recordWordPracticeAttempt(
  attempt: WordPracticeAttemptInput,
  labels: readonly string[] = BISINDO_WORD_LABELS,
): Promise<WordPracticeStats> {
  const expectedUserId = readExpectedUserId();
  const modelVersion = attempt.modelVersion ?? DEFAULT_WORD_MODEL_VERSION;
  const normalizedConfidence =
    typeof attempt.confidence === "number" &&
    Number.isFinite(attempt.confidence)
      ? Math.max(0, Math.min(1, Number(attempt.confidence.toFixed(4))))
      : null;

  return wordPracticeWriteQueue.enqueue(async () => {
    const supabase = createClient();
    const userId = requireExpectedUserId(await expectedUserId);
    const raw = await executeSupabaseRequest(() =>
      supabase.rpc("record_word_practice_attempt", {
        p_expected_user_id: userId,
        p_attempt_id: attempt.id,
        p_word_label: attempt.word,
        p_is_correct: attempt.correct,
        p_outcome: attempt.outcome,
        p_predicted_label: attempt.predictedLabel ?? null,
        p_confidence: normalizedConfidence,
        p_model_version: modelVersion,
        p_attempted_at: attempt.attemptedAt,
        p_source: attempt.source ?? "practice_page",
      }),
    );
    return normalizeWordPracticeStats(raw, labels);
  });
}

export function resetWordPracticeStats(
  options: {
    modelVersion?: string;
    labels?: readonly string[];
  } = {},
): Promise<WordPracticeStats> {
  const expectedUserId = readExpectedUserId();
  const modelVersion = options.modelVersion ?? DEFAULT_WORD_MODEL_VERSION;
  const labels = options.labels ?? BISINDO_WORD_LABELS;

  return wordPracticeWriteQueue.enqueue(async () => {
    const supabase = createClient();
    const userId = requireExpectedUserId(await expectedUserId);
    const raw = await executeSupabaseRequest(() =>
      supabase.rpc("reset_word_practice_stats", {
        p_expected_user_id: userId,
        p_model_version: modelVersion,
      }),
    );
    return normalizeWordPracticeStats(raw, labels);
  });
}
