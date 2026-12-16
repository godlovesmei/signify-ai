import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyWordPracticeAttempt,
  createDefaultWordPracticeStats,
  getWordPracticeStats,
  normalizeWordPracticeStats,
  pickAdaptiveWord,
  recordWordPracticeAttempt,
  resetWordPracticeStats,
  resolveWordPracticeSource,
} from "./wordPracticeData";

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: mocks.getSession,
    },
    rpc: mocks.rpc,
  }),
}));

describe("wordPracticeData", () => {
  beforeEach(() => {
    mocks.getSession.mockReset().mockResolvedValue({
      data: { session: { user: { id: "user-123" } } },
      error: null,
    });
    mocks.rpc.mockReset();
  });

  it("normalizes raw stats and clamps invalid counters", () => {
    const stats = normalizeWordPracticeStats(
      {
        totalAttempts: 3,
        correctAttempts: 9,
        currentStreak: 2,
        bestStreak: 1,
        lastPlayedAt: "2026-12-07T02:00:00Z",
        byWord: {
          Halo: { attempts: 2, correct: 5 },
          IgnoredWord: { attempts: 10, correct: 10 },
        },
      },
      ["Halo", "Makan"],
    );

    expect(stats.totalAttempts).toBe(3);
    expect(stats.correctAttempts).toBe(3);
    expect(stats.currentStreak).toBe(2);
    expect(stats.bestStreak).toBe(2);
    expect(stats.byWord).toEqual({
      Halo: { attempts: 2, correct: 2 },
      Makan: { attempts: 0, correct: 0 },
    });
  });

  it("updates streaks and per-word counts optimistically", () => {
    const initial = createDefaultWordPracticeStats(["Halo", "Makan"]);
    const afterMatch = applyWordPracticeAttempt(initial, {
      word: "Halo",
      correct: true,
      attemptedAt: "2026-12-07T02:00:00Z",
    });
    expect(afterMatch.totalAttempts).toBe(1);
    expect(afterMatch.correctAttempts).toBe(1);
    expect(afterMatch.currentStreak).toBe(1);
    expect(afterMatch.bestStreak).toBe(1);
    expect(afterMatch.byWord.Halo).toEqual({ attempts: 1, correct: 1 });

    const afterMismatch = applyWordPracticeAttempt(afterMatch, {
      word: "Halo",
      correct: false,
      attemptedAt: "2026-12-07T02:01:00Z",
    });
    expect(afterMismatch.totalAttempts).toBe(2);
    expect(afterMismatch.correctAttempts).toBe(1);
    expect(afterMismatch.currentStreak).toBe(0);
    expect(afterMismatch.bestStreak).toBe(1);
    expect(afterMismatch.byWord.Halo).toEqual({ attempts: 2, correct: 1 });
  });

  it("prioritizes unattempted and lowest-accuracy words in pickAdaptiveWord", () => {
    const stats = createDefaultWordPracticeStats(["Apa", "Halo", "Makan"]);
    stats.byWord.Apa = { attempts: 5, correct: 5 };
    stats.byWord.Halo = { attempts: 4, correct: 1 };
    stats.byWord.Makan = { attempts: 0, correct: 0 };

    expect(pickAdaptiveWord(stats, ["Apa", "Halo", "Makan"], "Halo", () => 0)).toBe(
      "Makan",
    );

    stats.byWord.Makan = { attempts: 2, correct: 2 };
    expect(pickAdaptiveWord(stats, ["Apa", "Halo", "Makan"], "Apa", () => 0)).toBe(
      "Halo",
    );
  });

  it("resolves allow-listed practice sources", () => {
    expect(resolveWordPracticeSource("reference")).toBe("reference_shortcut");
    expect(resolveWordPracticeSource("vocab")).toBe("vocab_shortcut");
    expect(resolveWordPracticeSource("other")).toBe("practice_page");
    expect(resolveWordPracticeSource(null)).toBe("practice_page");
  });

  it("calls hardened Supabase RPCs for get, record, and reset", async () => {
    mocks.rpc.mockResolvedValue({
      data: {
        totalAttempts: 1,
        correctAttempts: 1,
        currentStreak: 1,
        bestStreak: 1,
        lastPlayedAt: "2026-12-07T03:00:00Z",
        byWord: { Halo: { attempts: 1, correct: 1 } },
      },
      error: null,
    });

    const fetched = await getWordPracticeStats({ labels: ["Halo"] });
    expect(mocks.rpc).toHaveBeenCalledWith("get_word_practice_stats", {
      p_model_version: "temporal-v3-bigru",
    });
    expect(fetched.byWord.Halo).toEqual({ attempts: 1, correct: 1 });

    await recordWordPracticeAttempt(
      {
        id: "attempt-1",
        word: "Halo",
        correct: true,
        outcome: "matched",
        predictedLabel: "Halo",
        confidence: 0.961234,
        attemptedAt: "2026-12-07T03:00:00Z",
        source: "vocab_shortcut",
      },
      ["Halo"],
    );
    expect(mocks.rpc).toHaveBeenCalledWith("record_word_practice_attempt", {
      p_expected_user_id: "user-123",
      p_attempt_id: "attempt-1",
      p_word_label: "Halo",
      p_is_correct: true,
      p_outcome: "matched",
      p_predicted_label: "Halo",
      p_confidence: 0.9612,
      p_model_version: "temporal-v3-bigru",
      p_attempted_at: "2026-12-07T03:00:00Z",
      p_source: "vocab_shortcut",
    });

    await resetWordPracticeStats({ labels: ["Halo"] });
    expect(mocks.rpc).toHaveBeenCalledWith("reset_word_practice_stats", {
      p_expected_user_id: "user-123",
      p_model_version: "temporal-v3-bigru",
    });
  });
});
