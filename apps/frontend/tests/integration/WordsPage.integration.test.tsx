import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PreferencesProvider } from "@/components/providers/PreferencesProvider";
import * as navigation from "@/i18n/navigation";
import messages from "@/messages/en.json";
import WordsPageContent from "@/app/[locale]/(workspace)/words/_content";
import type { WordConfigResponse, WordPredictionResponse } from "@/lib/words/wordApi";
import { SEGMENTATION_DEFAULTS } from "@/lib/words/wordSegmenter";

const mocks = vi.hoisted(() => ({
  getConfig: vi.fn(),
  listEvents: vi.fn(),
  predict: vi.fn(),
  preloadModel: vi.fn(),
  createExtractor: vi.fn(),
  push: vi.fn(),
  stopTrack: vi.fn(),
  closeExtractor: vi.fn(),
  lastControllerOptions: null as null | {
    onStateChange?: (snap: unknown) => void;
    onPrediction?: (prediction: WordPredictionResponse) => void;
  },
}));

vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
      onAuthStateChange: vi.fn(() => ({
        data: { subscription: { unsubscribe: vi.fn() } },
      })),
    },
  }),
}));

vi.mock("@/lib/words/wordApi", async (original) => ({
  ...(await original<typeof import("@/lib/words/wordApi")>()),
  wordApi: {
    getConfig: mocks.getConfig,
    listEvents: mocks.listEvents,
    predict: mocks.predict,
    preloadModel: mocks.preloadModel,
  },
}));

vi.mock("@/lib/words/wordExtractorRuntime", () => ({
  createWordExtractorRuntime: mocks.createExtractor,
}));

vi.mock("@/lib/words/wordStreamController", () => ({
  WordStreamController: class MockController {
    constructor(options: {
      onStateChange?: (snap: unknown) => void;
      onPrediction?: (prediction: WordPredictionResponse) => void;
    }) {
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
    getRingBufferFrames() {
      return [];
    }
    processFrame() {
      return Promise.resolve(false);
    }
    retryLastFailed() {
      return false;
    }
    dismissFailedAttempt() {}
    resetSession() {}
  },
}));

const READY_CONFIG: WordConfigResponse = {
  ready: true,
  task: "isolated_words_automatic_segments",
  model_version: "temporal-v2",
  architecture: "lstm",
  labels: ["Makan", "Minum"],
  preprocess: { sampling_hz: 15 },
  feature_version: "bisindo.xy49.v2",
  extractor: {},
  extractor_id: "a".repeat(64),
  policy: { threshold: 0.5, margin: 0.0, temperature: 0.4, status: "development_only" },
  release_stage: "experimental",
  stream: {
    segmentation_location: "browser",
    unit: "one final segment per attempt_id",
    per_word_buttons: false,
    single_hand_is_valid: true,
    segmentation: SEGMENTATION_DEFAULTS,
  },
  inference_device: "browser-onnx",
  max_frames: 150,
  max_body_bytes: 524_288,
  event_store_ready: true,
};

function renderPage() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PreferencesProvider>
        <WordsPageContent />
      </PreferencesProvider>
    </NextIntlClientProvider>,
  );
}

describe("WordsPageContent integration", () => {
  beforeEach(() => {
    mocks.lastControllerOptions = null;
    mocks.push.mockReset();
    mocks.stopTrack.mockReset();
    mocks.closeExtractor.mockReset();

    vi.spyOn(navigation, "useRouter").mockReturnValue({
      ...navigation.useRouter(),
      push: mocks.push,
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();

    mocks.getConfig.mockReset().mockResolvedValue(READY_CONFIG);
    mocks.listEvents.mockReset().mockResolvedValue({ items: [], next_offset: null });
    mocks.preloadModel.mockReset().mockResolvedValue({ warmupMs: 12, modelVersion: "temporal-v2" });
    mocks.createExtractor.mockReset().mockResolvedValue({
      kind: "worker",
      delegate: "CPU",
      metadata: {},
      detectFrame: vi.fn(),
      reset: vi.fn(),
      close: mocks.closeExtractor,
    });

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

  it("loads config/events, opens vocab & diagnostics, runs automatic mode, and cleans up on handoff", async () => {
    renderPage();

    // Open active vocabulary modal & diagnostics drawer from clean header
    const vocabButton = await screen.findByRole("button", { name: "2 Active Words" });
    fireEvent.click(vocabButton);
    expect(await screen.findByText("2 Active BISINDO Words")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Practice word Makan/i }));
    expect(mocks.push).toHaveBeenCalledWith(
      "/practice?mode=words&target=Makan&from=vocab",
    );

    fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
    expect(await screen.findByText("Extraction Telemetry")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    const startButton = await screen.findByRole("button", { name: "Enable automatic camera" });
    await waitFor(() => expect(startButton).toBeEnabled());
    fireEvent.click(startButton);

    await screen.findByRole("button", { name: "Stop camera" });
    expect(mocks.createExtractor).toHaveBeenCalledWith({ delegate: "auto" });
    expect(mocks.preloadModel).toHaveBeenCalledTimes(1);
    expect(mocks.lastControllerOptions).not.toBeNull();

    // Emit the same word twice -> repeated word allowed in phrase bar, no duplicate history by event_id.
    const pred1: WordPredictionResponse = {
      attempt_id: "10000000-0000-4000-8000-000000000001",
      event_id: "20000000-0000-4000-8000-000000000001",
      created_at: "2026-11-20T12:00:00Z",
      replayed: false,
      model_version: "temporal-v2",
      feature_version: "bisindo.xy49.v2",
      policy_status: "development_only",
      release_stage: "experimental",
      decision: "RECOGNIZED",
      label: "Makan",
      class_index: 0,
      confidence: 0.95,
      margin: 0.9,
      reason: null,
      top_k: [{ label: "Makan", confidence: 0.95 }],
      quality: null,
      inference_ms: 1.0,
      processing_ms: 4.5,
    };
    const pred2: WordPredictionResponse = {
      ...pred1,
      attempt_id: "10000000-0000-4000-8000-000000000002",
      event_id: "20000000-0000-4000-8000-000000000002",
    };

    act(() => {
      mocks.lastControllerOptions?.onPrediction?.(pred1);
      mocks.lastControllerOptions?.onPrediction?.(pred2);
    });
    await screen.findByText("Makan Makan");

    // Hero recognized word stage sits above Phrase Builder so the word is immediately clear.
    const heroStage = screen.getByRole("region", { name: "Current recognized word" });
    const phraseSection = screen.getByRole("region", { name: "Phrase Builder" });
    expect(
      heroStage.compareDocumentPosition(phraseSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Unrecognized result triggers Bunga handoff with camera & extractor cleanup.
    const unrecognized: WordPredictionResponse = {
      ...pred1,
      event_id: "20000000-0000-4000-8000-000000000003",
      decision: "UNRECOGNIZED",
      label: null,
      class_index: null,
      confidence: 0.52,
      margin: 0.08,
      top_k: [{ label: "Minum", confidence: 0.52 }],
    };
    act(() => {
      mocks.lastControllerOptions?.onStateChange?.({
        generation: 1,
        segmenterState: "WAIT_REARM",
        activeSegmentFrames: 0,
        bufferedFrames: 0,
        isExtracting: false,
        isPredicting: false,
        activeAttemptId: null,
        hasPendingSegment: false,
        pendingAttemptId: null,
        latestPrediction: unrecognized,
        lastDroppedSegment: null,
        failedAttempt: null,
        metrics: {
          sampledFrames: 12,
          droppedWhileExtracting: 0,
          droppedQueueFull: 0,
          staleExtractionsIgnored: 0,
          staleResponsesIgnored: 0,
        },
      });
    });

    const contributeButton = await screen.findByRole("button", { name: /Contribute "Minum"/i });
    fireEvent.click(contributeButton);

    expect(mocks.stopTrack).toHaveBeenCalled();
    expect(mocks.closeExtractor).toHaveBeenCalled();
    expect(mocks.push).toHaveBeenCalledWith(
      "/contributions/new?returnTo=%2Frecognize%3Fmode%3Dwords&recognition_event_id=20000000-0000-4000-8000-000000000003&word=Minum",
    );
  });

  it("honors ?delegate=cpu query override and restarts with GPU when switched in Diagnostics", async () => {
    window.history.replaceState({}, "", "/id/recognize?mode=words&delegate=cpu");
    try {
      renderPage();
      const startButton = await screen.findByRole("button", { name: "Enable automatic camera" });
      await waitFor(() => expect(startButton).toBeEnabled());
      fireEvent.click(startButton);

      await screen.findByRole("button", { name: "Stop camera" });
      expect(mocks.createExtractor).toHaveBeenCalledWith({ delegate: "CPU" });

      fireEvent.click(screen.getByRole("button", { name: "Diagnostics" }));
      const gpuButton = await screen.findByRole("button", { name: "GPU" });
      fireEvent.click(gpuButton);

      await waitFor(() =>
        expect(mocks.createExtractor).toHaveBeenLastCalledWith({ delegate: "GPU" }),
      );
    } finally {
      window.history.replaceState({}, "", "/");
    }
  });

  it("keeps camera disabled when backend readiness is false", async () => {
    mocks.getConfig.mockResolvedValue({ ...READY_CONFIG, ready: false, event_store_ready: false });
    renderPage();

    await screen.findByText("Word recognition service is not ready");
    expect(screen.getByRole("button", { name: "Enable automatic camera" })).toBeDisabled();
  });
});
