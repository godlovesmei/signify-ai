import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PracticePageContent from "@/app/[locale]/(workspace)/practice/_content";
import type {
  WordConfigResponse,
  WordPredictRequest,
  WordPredictionResponse,
} from "@/lib/words/wordApi";
import {
  applyWordPracticeAttempt,
  createDefaultWordPracticeStats,
} from "@/lib/words/wordPracticeData";
import { SEGMENTATION_DEFAULTS } from "@/lib/words/wordSegmenter";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams("mode=words&target=Halo&from=reference"),
  getConfig: vi.fn(),
  predict: vi.fn(),
  getWordPracticeStats: vi.fn(),
  recordWordPracticeAttempt: vi.fn(),
  resetWordPracticeStats: vi.fn(),
  createExtractor: vi.fn(),
  closeExtractor: vi.fn(),
  stopTrack: vi.fn(),
  resetSession: vi.fn(),
  lastControllerOptions: null as null | {
    predictFn?: (
      payload: WordPredictRequest,
      opts?: { signal?: AbortSignal; maxBodyBytes?: number },
    ) => Promise<WordPredictionResponse>;
    onPrediction?: (prediction: WordPredictionResponse) => void;
    onStateChange?: (snapshot: unknown) => void;
  },
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/lib/words/wordApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/words/wordApi")>();
  return {
    ...actual,
    wordApi: {
      getConfig: mocks.getConfig,
      predict: mocks.predict,
      listEvents: vi.fn().mockResolvedValue({ items: [], next_offset: null }),
    },
  };
});

vi.mock("@/lib/words/wordPracticeData", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/words/wordPracticeData")>();
  return {
    ...actual,
    getWordPracticeStats: mocks.getWordPracticeStats,
    recordWordPracticeAttempt: mocks.recordWordPracticeAttempt,
    resetWordPracticeStats: mocks.resetWordPracticeStats,
  };
});

vi.mock("@/lib/words/wordExtractorRuntime", () => ({
  createWordExtractorRuntime: mocks.createExtractor,
}));

vi.mock("@/lib/words/wordStreamController", () => ({
  WordStreamController: class MockWordStreamController {
    constructor(options: typeof mocks.lastControllerOptions) {
      mocks.lastControllerOptions = options;
    }
    getSnapshot() {
      return {
        generation: 0,
        segmenterState: "WAITING",
        activeSegmentFrames: 0,
        bufferedFrames: 0,
        isExtracting: false,
        isPredicting: false,
        activeAttemptId: null,
        hasPendingSegment: false,
        pendingAttemptId: null,
        latestPrediction: null,
        lastDroppedSegment: null,
        failedAttempt: null,
        metrics: {
          sampledFrames: 0,
          droppedWhileExtracting: 0,
          droppedQueueFull: 0,
          staleExtractionsIgnored: 0,
          staleResponsesIgnored: 0,
        },
      };
    }
    async processFrame() {
      return false;
    }
    getRingBufferFrames() {
      return [];
    }
    resetSession() {
      mocks.resetSession();
    }
  },
}));

const READY_CONFIG: WordConfigResponse = {
  ready: true,
  task: "isolated_words_automatic_segments",
  model_version: "temporal-v2",
  architecture: "lstm",
  labels: ["Halo", "Makan", "Terima Kasih"],
  preprocess: { sampling_hz: 15 },
  feature_version: "bisindo.xy49.v2",
  extractor: null,
  extractor_id: "ext-1",
  policy: { threshold: 0.5, margin: 0, status: "development_only" },
  release_stage: "experimental",
  stream: {
    segmentation_location: "client",
    unit: "isolated_word",
    per_word_buttons: false,
    single_hand_is_valid: true,
    segmentation: SEGMENTATION_DEFAULTS,
  },
  inference_device: "wasm",
  max_frames: 150,
  max_body_bytes: 524_288,
  event_store_ready: true,
};

function makePrediction(
  overrides: Partial<WordPredictionResponse>,
): WordPredictionResponse {
  return {
    attempt_id: "10000000-0000-4000-8000-000000000001",
    event_id: "20000000-0000-4000-8000-000000000001",
    created_at: "2026-12-07T04:00:00Z",
    replayed: false,
    persisted: false,
    model_version: "temporal-v2",
    feature_version: "bisindo.xy49.v2",
    policy_status: "development_only",
    release_stage: "experimental",
    decision: "RECOGNIZED",
    label: "Halo",
    class_index: 0,
    confidence: 0.94,
    margin: 0.85,
    reason: null,
    top_k: [{ label: "Halo", confidence: 0.94 }],
    quality: null,
    inference_ms: 2,
    processing_ms: 5,
    ...overrides,
  };
}

describe("PracticePageContent word mode integration", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co");
    mocks.searchParams = new URLSearchParams(
      "mode=words&target=Halo&from=reference",
    );
    mocks.lastControllerOptions = null;
    mocks.getConfig.mockReset().mockResolvedValue(READY_CONFIG);
    mocks.predict.mockReset().mockResolvedValue(makePrediction({}));
    mocks.closeExtractor.mockReset();
    mocks.stopTrack.mockReset();
    mocks.resetSession.mockReset();

    let serverStats = createDefaultWordPracticeStats();
    mocks.getWordPracticeStats.mockReset().mockImplementation(async () => serverStats);
    mocks.recordWordPracticeAttempt
      .mockReset()
      .mockImplementation(async (attempt) => {
        serverStats = applyWordPracticeAttempt(serverStats, attempt);
        return serverStats;
      });
    mocks.resetWordPracticeStats.mockReset().mockImplementation(async () => {
      serverStats = createDefaultWordPracticeStats();
      return serverStats;
    });

    mocks.createExtractor.mockReset().mockResolvedValue({
      kind: "worker",
      delegate: "CPU",
      metadata: {},
      detectFrame: vi.fn(),
      reset: vi.fn(),
      close: mocks.closeExtractor,
    });

    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue({
          getTracks: () => [{ stop: mocks.stopTrack }],
        }),
        enumerateDevices: vi.fn().mockResolvedValue([]),
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("honors deep-linked target, disables event persistence, and enforces word scoring rules", async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <PracticePageContent />
      </NextIntlClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: "Halo" }),
    ).toBeInTheDocument();

    const startBtn = await screen.findByRole("button", {
      name: "Enable automatic camera",
    });
    await waitFor(() => expect(startBtn).toBeEnabled());
    fireEvent.click(startBtn);

    await screen.findByRole("button", { name: "Stop camera" });
    expect(mocks.lastControllerOptions?.predictFn).toBeTypeOf("function");

    // Verify predictFn forwards persistEvent: false so free history is untouched.
    await mocks.lastControllerOptions!.predictFn!({} as WordPredictRequest, {});
    expect(mocks.predict).toHaveBeenCalledWith({}, { persistEvent: false });

    // 1. UNRECOGNIZED gives hint without recording attempt
    act(() => {
      mocks.lastControllerOptions?.onPrediction?.(
        makePrediction({
          decision: "UNRECOGNIZED",
          label: null,
          confidence: null,
          top_k: [{ label: "Halo", confidence: 0.42 }],
        }),
      );
    });
    expect(
      screen.getByText(/Close! Target "Halo" appeared in top candidates \(42%\)/i),
    ).toBeInTheDocument();
    expect(mocks.recordWordPracticeAttempt).not.toHaveBeenCalled();

    // 2. INVALID_INPUT gives posture feedback without recording attempt
    act(() => {
      mocks.lastControllerOptions?.onPrediction?.(
        makePrediction({ decision: "INVALID_INPUT", label: null, confidence: null }),
      );
    });
    expect(
      screen.getByText(/Framing unclear\. Keep both shoulders and hands visible/i),
    ).toBeInTheDocument();
    expect(mocks.recordWordPracticeAttempt).not.toHaveBeenCalled();

    // 3. Mismatched recognized word records is_correct: false (outcome: mismatched) and keeps target
    act(() => {
      mocks.lastControllerOptions?.onPrediction?.(
        makePrediction({
          decision: "RECOGNIZED",
          label: "Makan",
          confidence: 0.81,
        }),
      );
    });
    await waitFor(() =>
      expect(mocks.recordWordPracticeAttempt).toHaveBeenCalledWith(
        expect.objectContaining({
          word: "Halo",
          correct: false,
          outcome: "mismatched",
          predictedLabel: "Makan",
          source: "reference_shortcut",
        }),
        expect.any(Array),
      ),
    );
    expect(
      screen.getByRole("heading", { level: 2, name: "Halo" }),
    ).toBeInTheDocument();

    // 4. Matched word records is_correct: true (outcome: matched) with subsequent source = practice_page
    act(() => {
      mocks.lastControllerOptions?.onPrediction?.(
        makePrediction({
          decision: "RECOGNIZED",
          label: "Halo",
          confidence: 0.95,
        }),
      );
    });
    await waitFor(() =>
      expect(mocks.recordWordPracticeAttempt).toHaveBeenLastCalledWith(
        expect.objectContaining({
          word: "Halo",
          correct: true,
          outcome: "matched",
          predictedLabel: "Halo",
          source: "practice_page",
        }),
        expect.any(Array),
      ),
    );
    expect(mocks.resetSession).toHaveBeenCalled();
  });
});
