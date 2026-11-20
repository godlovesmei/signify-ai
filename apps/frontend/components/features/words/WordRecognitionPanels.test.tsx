import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import messages from "@/messages/en.json";
import type { WordPredictionResponse } from "@/lib/words/wordApi";
import WordDecisionPanel from "./WordDecisionPanel";
import WordHistoryList from "./WordHistoryList";
import WordPhraseBar from "./WordPhraseBar";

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
    model_version: "baseline-v1",
    feature_version: "bisindo.xy49.v1",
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
  it("renders RECOGNIZED state with experimental policy label and wrong-prediction contribute action", () => {
    const onContribute = vi.fn();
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
        />,
      ),
    );

    expect(screen.getByText("Makan")).toBeInTheDocument();
    expect(screen.getByText("Experimental · OOD unvalidated")).toBeInTheDocument();
    expect(screen.getByText("94%")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Wrong result\? Contribute/i }));
    expect(onContribute).toHaveBeenCalledWith({
      eventId: "22222222-2222-4222-8222-222222222222",
      word: "Makan",
    });
  });

  it("renders UNRECOGNIZED state with candidate chip and contribute handoff", () => {
    const onContribute = vi.fn();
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
        />,
      ),
    );

    expect(screen.getByText(/did not match the 40 active words/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: 'Contribute "Ramah"' }));
    expect(onContribute).toHaveBeenCalledWith({
      eventId: "22222222-2222-4222-8222-222222222222",
      word: "Ramah",
    });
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
  it("renders repeated words in WordPhraseBar and invokes edit/speak actions", () => {
    const onDeleteLast = vi.fn();
    const onClearAll = vi.fn();
    const onSpeak = vi.fn();

    render(
      wrap(
        <WordPhraseBar
          words={["Saya", "Makan", "Makan"]}
          isSpeaking={false}
          isTtsError={false}
          onDeleteLast={onDeleteLast}
          onClearAll={onClearAll}
          onSpeak={onSpeak}
        />,
      ),
    );

    expect(screen.getByText("Saya Makan Makan")).toBeInTheDocument();
    expect(screen.getByText("3 words")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete last word" }));
    expect(onDeleteLast).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Clear phrase" }));
    expect(onClearAll).toHaveBeenCalledOnce();
  });

  it("renders durable history rows, replay marker, and contribute triggers", () => {
    const onContributeEvent = vi.fn();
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
        />,
      ),
    );

    expect(screen.getByText("Idempotent replay")).toBeInTheDocument();
    expect(screen.getByText("no_hands")).toBeInTheDocument();
    const contributeButtons = screen.getAllByRole("button", { name: "Contribute this word" });
    expect(contributeButtons).toHaveLength(1);
    fireEvent.click(contributeButtons[0]);
    expect(onContributeEvent).toHaveBeenCalledWith(recognized);
  });
});
