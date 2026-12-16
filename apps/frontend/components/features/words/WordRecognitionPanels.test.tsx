import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import messages from "@/messages/en.json";
import type { WordConfigResponse, WordPredictionResponse } from "@/lib/words/wordApi";
import { SEGMENTATION_DEFAULTS } from "@/lib/words/wordSegmenter";
import WordDecisionPanel from "./WordDecisionPanel";
import WordDiagnosticsDrawer from "./WordDiagnosticsDrawer";
import WordHistoryList from "./WordHistoryList";
import WordPhraseBar from "./WordPhraseBar";
import WordVocabularyModal from "./WordVocabularyModal";

function wrap(ui: React.ReactNode) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      {ui}
    </NextIntlClientProvider>
  );
}

function makePrediction(
  overrides: Partial<WordPredictionResponse> = {},
): WordPredictionResponse {
  return {
    attempt_id: "11111111-1111-4111-8111-111111111111",
    event_id: "22222222-2222-4222-8222-222222222222",
    created_at: "2026-11-20T12:00:00Z",
    replayed: false,
    model_version: "temporal-v2",
    feature_version: "bisindo.xy49.v2",
    policy_status: "development_only",
    release_stage: "experimental",
    decision: "RECOGNIZED",
    label: "Makan",
    class_index: 18,
    confidence: 0.94,
    margin: 0.85,
    reason: null,
    top_k: [
      { label: "Makan", confidence: 0.94 },
      { label: "Minum", confidence: 0.09 },
    ],
    quality: null,
    inference_ms: 1.1,
    processing_ms: 4.8,
    ...overrides,
  };
}

describe("WordDecisionPanel", () => {
  it("renders RECOGNIZED state with friendly confidence, 1-click quick-swap, and wrong-prediction contribute action", () => {
    const onContribute = vi.fn();
    const onReplaceLastWord = vi.fn();

    render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={makePrediction()}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={onContribute}
          onReplaceLastWord={onReplaceLastWord}
        />,
      ),
    );

    const heroWord = screen.getByText("Makan");
    expect(heroWord).toBeInTheDocument();
    expect(heroWord).toHaveAttribute("data-word-recognized-label");
    expect(screen.getByText(/High match · 94%/)).toBeInTheDocument();
    const confidenceBar = screen.getByRole("progressbar", {
      name: /Detection confidence 94%/i,
    });
    expect(confidenceBar).toHaveAttribute("aria-valuenow", "94");

    fireEvent.click(screen.getByRole("button", { name: /Did you mean "Minum"\?/i }));
    expect(onReplaceLastWord).toHaveBeenCalledWith("Minum");

    fireEvent.click(screen.getByRole("button", { name: /Wrong result\? Contribute/i }));
    expect(onContribute).toHaveBeenCalledWith({
      eventId: "22222222-2222-4222-8222-222222222222",
      word: "Makan",
    });
  });

  it("renders calm standby stage and live collecting frame progress before a word is recognized", () => {
    const { rerender } = render(
      wrap(
        <WordDecisionPanel
          cameraActive={false}
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={null}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.getByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("Ready to detect BISINDO words")).toBeInTheDocument();

    rerender(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="COLLECTING"
          isPredicting={false}
          activeSegmentFrames={18}
          latestPrediction={null}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.getByText("18f")).toBeInTheDocument();
    expect(screen.getByText("Motion Captured")).toBeInTheDocument();
  });

  it("immediately switches to active capture and closing-pause countdown even after a prior recognized word", () => {
    const { rerender } = render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="COLLECTING"
          isPredicting={false}
          activeSegmentFrames={14}
          quietProgress={0.65}
          isHoldingQuiet
          latestPrediction={makePrediction({ label: "Makan" })}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.getAllByText("Closing pause...").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("65%")).toBeInTheDocument();
    expect(screen.getByText("Last: Makan")).toBeInTheDocument();
    expect(screen.queryByText("Word detected")).not.toBeInTheDocument();

    rerender(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting
          latestPrediction={makePrediction({ label: "Makan" })}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.getAllByText("Matching sign...").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Last: Makan")).toBeInTheDocument();
  });

  it("renders calm UNRECOGNIZED state for vague low-confidence signs without raw percentage or 1-click confirm", () => {
    const onContribute = vi.fn();
    const onAcceptCandidate = vi.fn();
    const onDismissPrediction = vi.fn();

    render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={makePrediction({
            decision: "UNRECOGNIZED",
            label: null,
            class_index: null,
            confidence: 0.55,
            margin: 0.1,
            top_k: [{ label: "Ramah", confidence: 0.55 }],
          })}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={onContribute}
          onAcceptCandidate={onAcceptCandidate}
          onDismissPrediction={onDismissPrediction}
        />,
      ),
    );

    expect(screen.getByText(/Sign was slightly unclear/i)).toBeInTheDocument();
    expect(screen.queryByText(/55%/)).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add "Ramah"/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Repeat sign/i }));
    expect(onDismissPrediction).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: /Contribute "Ramah"/i }));
    expect(onContribute).toHaveBeenCalledWith({
      eventId: "22222222-2222-4222-8222-222222222222",
      word: "Ramah",
    });
  });

  it("renders plausible OOD near-misses calmly without raw percentage and allows 1-click confirmation", () => {
    const onAcceptCandidate = vi.fn();
    render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={makePrediction({
            decision: "UNRECOGNIZED",
            label: null,
            class_index: null,
            confidence: 0.9946,
            margin: 0.98,
            energy: -5.7754,
            reason: "high_ood_energy",
            top_k: [{ label: "Selamat Pagi", confidence: 0.9946 }],
          })}
          lastDroppedSegment={null}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
          onAcceptCandidate={onAcceptCandidate}
        />,
      ),
    );

    expect(screen.getByText("Closest candidate")).toBeInTheDocument();
    expect(screen.getByText("Closest candidate: Selamat Pagi")).toBeInTheDocument();
    expect(screen.queryByText(/99%/)).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Add "Selamat Pagi"/i }));
    expect(onAcceptCandidate).toHaveBeenCalledWith("Selamat Pagi");
  });

  it("separates INVALID_INPUT / tracking_lost from UNRECOGNIZED without offering contribution", () => {
    render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAIT_REARM"
          isPredicting={false}
          latestPrediction={makePrediction()}
          lastDroppedSegment={{
            attemptId: "33333333-3333-4333-8333-333333333333",
            reason: "tracking_lost",
            atMs: 1200,
          }}
          failedAttempt={null}
          onRetryFailed={vi.fn()}
          onDismissFailed={vi.fn()}
          onReloadConfig={vi.fn()}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.getByText(/Hand tracking was lost mid-segment/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Contribute/i })).not.toBeInTheDocument();
  });

  it("separates failedAttempt service errors and supports retry or contract reload", () => {
    const onRetry = vi.fn();
    const onReload = vi.fn();
    const onDismiss = vi.fn();

    const { rerender } = render(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={null}
          lastDroppedSegment={null}
          failedAttempt={{
            attemptId: "44444444-4444-4444-8444-444444444444",
            payload: {} as never,
            code: "inference_timeout",
            status: 504,
            retryable: true,
          }}
          onRetryFailed={onRetry}
          onDismissFailed={onDismiss}
          onReloadConfig={onReload}
          onContribute={vi.fn()}
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: /Retry same attempt/i }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(
      wrap(
        <WordDecisionPanel
          cameraActive
          segmenterState="WAITING"
          isPredicting={false}
          latestPrediction={null}
          lastDroppedSegment={null}
          failedAttempt={{
            attemptId: "44444444-4444-4444-8444-444444444444",
            payload: {} as never,
            code: "model_contract_mismatch",
            status: 409,
            retryable: false,
          }}
          onRetryFailed={onRetry}
          onDismissFailed={onDismiss}
          onReloadConfig={onReload}
          onContribute={vi.fn()}
        />,
      ),
    );

    expect(screen.queryByRole("button", { name: /Retry same attempt/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Reload configuration/i }));
    expect(onReload).toHaveBeenCalledOnce();
  });
});

describe("WordPhraseBar & WordHistoryList", () => {
  it("renders removable word chips, speaks/stops speech, and invokes edit actions", () => {
    const onRemoveAt = vi.fn();
    const onDeleteLast = vi.fn();
    const onClearAll = vi.fn();
    const onSpeak = vi.fn();
    const onStopSpeaking = vi.fn();

    const { rerender } = render(
      wrap(
        <WordPhraseBar
          words={["Saya", "Makan", "Makan"]}
          isSpeaking={false}
          isTtsError={false}
          onRemoveAt={onRemoveAt}
          onDeleteLast={onDeleteLast}
          onClearAll={onClearAll}
          onSpeak={onSpeak}
          onStopSpeaking={onStopSpeaking}
        />,
      ),
    );

    expect(screen.getByText("Saya Makan Makan")).toBeInTheDocument();
    expect(screen.getByText("3 words")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Remove word Saya" }));
    expect(onRemoveAt).toHaveBeenCalledWith(0);

    fireEvent.click(screen.getByRole("button", { name: "Read Aloud" }));
    expect(onSpeak).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Delete last word" }));
    expect(onDeleteLast).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Clear phrase" }));
    expect(onClearAll).toHaveBeenCalledOnce();

    rerender(
      wrap(
        <WordPhraseBar
          words={["Saya"]}
          isSpeaking
          isTtsError={false}
          onDeleteLast={onDeleteLast}
          onClearAll={onClearAll}
          onSpeak={onSpeak}
          onStopSpeaking={onStopSpeaking}
        />,
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Stop Speech" }));
    expect(onStopSpeaking).toHaveBeenCalledOnce();
  });

  it("filters session history between Recognized and All Events, and supports add-again and contribute", () => {
    const onContributeEvent = vi.fn();
    const onAddWord = vi.fn();
    const recognized = makePrediction({ replayed: true });
    const invalid = makePrediction({
      event_id: "55555555-5555-4555-8555-555555555555",
      decision: "INVALID_INPUT",
      label: null,
      confidence: null,
      reason: "no_hands",
    });

    render(
      wrap(
        <WordHistoryList
          events={[recognized, invalid]}
          loading={false}
          error={false}
          hasMore
          onRefresh={vi.fn()}
          onLoadMore={vi.fn()}
          onContributeEvent={onContributeEvent}
          onAddWord={onAddWord}
        />,
      ),
    );

    // Default filter hides INVALID_INPUT noise
    expect(screen.getByText("Makan")).toBeInTheDocument();
    expect(screen.getByText("Idempotent replay")).toBeInTheDocument();
    expect(screen.queryByText("no_hands")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add Makan to phrase again" }));
    expect(onAddWord).toHaveBeenCalledWith("Makan");

    const contributeButtons = screen.getAllByRole("button", { name: "Contribute this word" });
    expect(contributeButtons).toHaveLength(1);
    fireEvent.click(contributeButtons[0]);
    expect(onContributeEvent).toHaveBeenCalledWith(recognized);

    // Switching to All Events reveals INVALID_INPUT row
    fireEvent.click(screen.getByRole("button", { name: "All Events" }));
    expect(screen.getByText("no_hands")).toBeInTheDocument();
  });
});

describe("WordVocabularyModal & WordDiagnosticsDrawer", () => {
  it("filters active vocabulary by search and category and triggers practice shortcut", () => {
    const onPracticeWord = vi.fn();
    const onOpenChange = vi.fn();

    render(
      wrap(
        <WordVocabularyModal
          open
          onOpenChange={onOpenChange}
          labels={["Halo", "Saya", "Makan", "Senang", "Apa"]}
          onPracticeWord={onPracticeWord}
        />,
      ),
    );

    expect(screen.getByText("5 Active BISINDO Words")).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText("Search BISINDO words..."), {
      target: { value: "mak" },
    });
    expect(screen.getByText("Makan")).toBeInTheDocument();
    expect(screen.queryByText("Halo")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Practice word Makan/i }));
    expect(onPracticeWord).toHaveBeenCalledWith("Makan");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("renders model/policy telemetry, delegate switcher, raw score, and visual overlay switches in WordDiagnosticsDrawer", () => {
    const onToggleLandmarks = vi.fn();
    const onToggleScanline = vi.fn();
    const onChangeDelegatePreference = vi.fn();
    const config: WordConfigResponse = {
      ready: true,
      task: "isolated_words_automatic_segments",
      model_version: "temporal-v2",
      architecture: "lstm",
      labels: ["Halo", "Makan"],
      preprocess: { sampling_hz: 15 },
      feature_version: "bisindo.xy49.v2",
      extractor: {},
      extractor_id: "a".repeat(64),
      policy: {
        threshold: 0.5,
        margin: 0.0,
        temperature: 0.4,
        energy_threshold: -4.79,
        status: "development_only",
      },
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

    render(
      wrap(
        <WordDiagnosticsDrawer
          open
          onOpenChange={vi.fn()}
          config={config}
          runtimeKind="worker"
          cameraActive
          snapshot={{
            generation: 1,
            segmenterState: "WAITING",
            activeSegmentFrames: 0,
            bufferedFrames: 5,
            isExtracting: false,
            isPredicting: false,
            activeAttemptId: null,
            hasPendingSegment: false,
            pendingAttemptId: null,
            latestPrediction: null,
            lastDroppedSegment: null,
            failedAttempt: null,
            metrics: {
              sampledFrames: 42,
              droppedWhileExtracting: 1,
              droppedQueueFull: 0,
              staleExtractionsIgnored: 0,
              staleResponsesIgnored: 0,
              extractFps: 14.8,
              extractMsP50: 18.4,
              extractMsP95: 27.1,
              bitmapIpcMsP50: 2.3,
              bitmapIpcMsP95: 4.1,
              lastCommitReason: "hand_exit",
              lastEndpointWaitMs: 267.5,
              lastPreprocessMs: 0.34,
              lastOnnxMs: 1.25,
              extractorDelegate: "CPU",
              extractorPoseStride: 2,
              extractorInputResolution: "320×240",
              webglRenderer: "ANGLE (NVIDIA GeForce RTX 4050)",
              delegateFallbackReason: "gpu_init_failed",
              lastVelocity: 0.21,
              quietProgress: 0.5,
              isHoldingQuiet: true,
            },
            isHoldingQuiet: true,
          }}
          latestPrediction={makePrediction({ energy: -5.92 })}
          delegatePreference="auto"
          onChangeDelegatePreference={onChangeDelegatePreference}
          showLandmarks
          onToggleLandmarks={onToggleLandmarks}
          showScanline
          onToggleScanline={onToggleScanline}
        />,
      ),
    );

    expect(screen.getByText("temporal-v2")).toBeInTheDocument();
    expect(screen.getByText("Browser ONNX")).toBeInTheDocument();
    expect(screen.getByText("Experimental · OOD unvalidated")).toBeInTheDocument();
    expect(screen.getByText("CPU · stride 2 · 320×240 (gpu_init_failed)")).toBeInTheDocument();
    expect(screen.getByText("ANGLE (NVIDIA GeForce RTX 4050)")).toBeInTheDocument();
    expect(screen.getByText("94.0% · E -5.92")).toBeInTheDocument();
    expect(screen.getByText("2.3 / 4.1 ms")).toBeInTheDocument();
    expect(screen.getByText("18.4 / 27.1 ms")).toBeInTheDocument();
    expect(screen.getByText("267.5 ms (hand_exit)")).toBeInTheDocument();
    expect(screen.getByText("0.34 / 1.25 ms")).toBeInTheDocument();
    expect(screen.getByText("0.21 /s · 50%")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "CPU" }));
    expect(onChangeDelegatePreference).toHaveBeenCalledWith("CPU");

    fireEvent.click(screen.getByRole("switch", { name: "Show landmark overlay" }));
    expect(onToggleLandmarks).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole("switch", { name: "Show scanline sweep" }));
    expect(onToggleScanline).toHaveBeenCalledWith(false);
  });
});
