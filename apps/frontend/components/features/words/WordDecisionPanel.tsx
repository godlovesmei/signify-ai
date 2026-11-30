"use client";

import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Video,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { WordApiError, wordErrorKey, type WordPredictionResponse } from "@/lib/words/wordApi";
import type {
  WordDroppedSegmentNotice,
  WordFailedAttempt,
} from "@/lib/words/wordStreamController";
import type { SegmenterState } from "@/lib/words/wordSegmenter";

export interface WordDecisionPanelProps {
  cameraActive: boolean;
  segmenterState: SegmenterState;
  isPredicting: boolean;
  latestPrediction: WordPredictionResponse | null;
  lastDroppedSegment: WordDroppedSegmentNotice | null;
  failedAttempt: WordFailedAttempt | null;
  onRetryFailed: () => void;
  onDismissFailed: () => void;
  onReloadConfig: () => void;
  onContribute: (options: { eventId?: string; word?: string }) => void;
  onReplaceLastWord?: (word: string) => void;
  onAcceptCandidate?: (word: string) => void;
  onDismissPrediction?: () => void;
}

const KNOWN_INVALID_REASONS = new Set([
  "no_hands",
  "insufficient_observation",
  "missing_frames",
  "sequence_too_short",
  "sequence_too_long",
  "invalid_body_scale",
  "tracking_lost",
  "maximum_duration",
  "queue_full",
  "invalid_frame_count",
]);

function formatPct(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export default function WordDecisionPanel({
  cameraActive,
  segmenterState,
  isPredicting,
  latestPrediction,
  lastDroppedSegment,
  failedAttempt,
  onRetryFailed,
  onDismissFailed,
  onReloadConfig,
  onContribute,
  onReplaceLastWord,
  onAcceptCandidate,
  onDismissPrediction,
}: WordDecisionPanelProps) {
  const t = useTranslations("workspace.words");
  const reduceMotion = useReducedMotion();

  if (failedAttempt) {
    const errKey = wordErrorKey(
      new WordApiError(failedAttempt.status, failedAttempt.code, failedAttempt.retryable),
    );
    const knownKey = (
      [
        "unauthorized",
        "contractMismatch",
        "capacity",
        "timeout",
        "unavailable",
        "tooLarge",
        "invalidSequence",
        "network",
      ] as const
    ).includes(errKey as never)
      ? errKey
      : "network";

    return (
      <div
        role="alert"
        className="rounded-[16px] border border-[var(--color-error)]/40 bg-cohere-canvas p-4 text-cohere-ink sm:p-5"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[var(--color-error)]" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--color-error)]">
              {t("serviceErrorEyebrow")}
            </p>
            <h3 className="font-display text-lg text-cohere-ink">{t("serviceErrorTitle")}</h3>
            <p className="text-sm leading-relaxed text-cohere-body-muted">
              {t(`serviceErrors.${knownKey}`)}
            </p>
            <p className="font-mono text-[11px] tabular-nums text-cohere-muted">
              {t("attemptLabel")}: {failedAttempt.attemptId.slice(0, 8)}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              {failedAttempt.retryable && (
                <Button type="button" variant="primary" size="xs" onClick={onRetryFailed}>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  {t("retrySameAttempt")}
                </Button>
              )}
              {errKey === "contractMismatch" && (
                <Button type="button" variant="outline" size="xs" onClick={onReloadConfig}>
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  {t("reloadConfig")}
                </Button>
              )}
              <Button type="button" variant="ghost" size="xs" onClick={onDismissFailed}>
                {t("dismissAttempt")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const invalidReason = lastDroppedSegment
    ? lastDroppedSegment.reason
    : latestPrediction?.decision === "INVALID_INPUT"
      ? (latestPrediction.reason ?? "default")
      : null;

  if (invalidReason !== null) {
    const reasonKey = KNOWN_INVALID_REASONS.has(invalidReason)
      ? invalidReason
      : "default";

    return (
      <div
        role="status"
        className="rounded-[16px] border border-cohere-hairline bg-[var(--color-bg-tertiary)] p-4 text-[var(--color-text-on-surface-tertiary)] sm:p-5"
      >
        <p className="font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--color-action)]">
          {t("invalidInputEyebrow")}
        </p>
        <h3 className="mt-1 font-display text-lg">{t("invalidInputTitle")}</h3>
        <p className="mt-1 text-sm leading-relaxed opacity-85">
          {t(`invalidReasons.${reasonKey}`)}
        </p>
      </div>
    );
  }

  if (latestPrediction?.decision === "RECOGNIZED" && latestPrediction.label) {
    const confidence = latestPrediction.confidence ?? 0;
    const isHighConfidence = confidence >= 0.85;
    const secondCandidate = latestPrediction.top_k.find(
      (item) => item.label !== latestPrediction.label,
    );

    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={latestPrediction.event_id}
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="rounded-[16px] border border-[#cfe3c9] bg-[var(--cohere-pale-green)] p-4 text-[var(--cohere-green)] sm:p-5 dark:border-[#1e5a49] dark:bg-[#0d2a23] dark:text-[#d5fbe3]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em]">
              <CheckCircle2 className="size-3.5" aria-hidden="true" />
              {t("recognizedEyebrow")}
            </span>
            <span className="rounded-full border border-current/20 bg-white/60 px-2.5 py-0.5 font-mono text-[11px] tabular-nums dark:bg-black/25">
              {t(isHighConfidence ? "confidenceHigh" : "confidenceGood")} ·{" "}
              {formatPct(latestPrediction.confidence)}
            </span>
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline gap-2">
            <h3
              data-word-recognized-label
              className="font-display text-3xl leading-none tracking-[-0.02em] sm:text-4xl"
            >
              {latestPrediction.label}
            </h3>
            <span className="text-xs opacity-85">{t("recognizedAddedNote")}</span>
          </div>

          {/* 1-click quick-swap second candidate */}
          {secondCandidate && onReplaceLastWord && (
            <div className="mt-3.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onReplaceLastWord(secondCandidate.label)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-current/25 bg-white/75 px-3 py-1 text-xs font-medium transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus dark:bg-white/10 dark:hover:bg-white/15"
              >
                <span>{t("quickSwapPrompt", { word: secondCandidate.label })}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-85">
                  {Math.round(secondCandidate.confidence * 100)}%
                </span>
              </button>
            </div>
          )}

          {/* Subtle footer with Bunga dataset handoff */}
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-current/15 pt-3">
            <span className="font-mono text-[10px] opacity-85">
              {t(`streamStates.${segmenterState}`)}
            </span>
            <button
              type="button"
              onClick={() =>
                onContribute({
                  eventId: latestPrediction.event_id,
                  word: latestPrediction.label ?? undefined,
                })
              }
              className="inline-flex min-h-9 items-center gap-1.5 rounded-sm text-xs font-medium underline decoration-current/40 underline-offset-4 transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
            >
              <Video className="size-3.5" aria-hidden="true" />
              {t("reportWrong")}
            </button>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (latestPrediction?.decision === "UNRECOGNIZED") {
    const candidates = latestPrediction.top_k.slice(0, 2);
    const topGuess = candidates[0]?.label;

    return (
      <div
        role="status"
        aria-live="polite"
        className="rounded-[16px] border border-cohere-coral/60 bg-cohere-canvas p-4 text-cohere-ink sm:p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-cohere-coral/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.05em] text-cohere-ink dark:text-[#ffad9b]">
            <HelpCircle className="size-3.5 text-cohere-coral" aria-hidden="true" />
            {t("unrecognizedEyebrow")}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-cohere-body-muted">
            {t("confidenceLabel")}: {formatPct(latestPrediction.confidence)}
          </span>
        </div>

        <h3 className="mt-2.5 font-display text-xl leading-snug text-cohere-ink">
          {t("unrecognizedTitle")}
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-cohere-body-muted">
          {candidates.length > 0 ? t("unrecognizedConfirmBody") : t("unrecognizedBody")}
        </p>

        {/* 1-click confirm candidate actions */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {onAcceptCandidate &&
            candidates.map((item) => (
              <Button
                key={item.label}
                type="button"
                variant="outline"
                size="xs"
                onClick={() => onAcceptCandidate(item.label)}
                className="min-h-9 rounded-full"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                <span>{t("confirmCandidate", { word: item.label })}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-80">
                  {Math.round(item.confidence * 100)}%
                </span>
              </Button>
            ))}

          {onDismissPrediction && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onDismissPrediction}
              className="min-h-9"
            >
              {t("repeatHint")}
            </Button>
          )}
        </div>

        {/* Hairline-separated quiet handoff to Bunga's /contributions/new */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-cohere-hairline pt-3">
          <span className="text-xs text-cohere-body-muted">{t("unrecognizedDatasetCue")}</span>
          <button
            type="button"
            onClick={() =>
              onContribute({
                eventId: latestPrediction.event_id,
                word: topGuess,
              })
            }
            className="inline-flex min-h-9 items-center gap-1.5 rounded-sm text-xs font-medium text-cohere-ink underline decoration-cohere-hairline underline-offset-4 transition-colors hover:decoration-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
          >
            <Video className="size-3.5" aria-hidden="true" />
            <span>
              {topGuess
                ? t("contributeWithGuess", { word: topGuess })
                : t("contributeWord")}
            </span>
            <ArrowRight className="size-3" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  // Calm Ready / Collecting state
  const collecting = cameraActive && segmenterState === "COLLECTING";
  return (
    <div
      className={cn(
        "rounded-[16px] border p-4 transition-colors sm:p-5",
        collecting
          ? "border-cohere-coral/55 bg-cohere-stone/60"
          : "border-cohere-hairline bg-cohere-canvas",
      )}
    >
      <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-cohere-body-muted">
        <Sparkles className="size-3.5 text-cohere-coral" aria-hidden="true" />
        <span>
          {isPredicting
            ? t("streamStates.PREDICTING")
            : cameraActive
              ? t(`streamStates.${segmenterState}`)
              : t("decisionStatusEyebrow")}
        </span>
      </div>
      <h3 className="mt-1.5 font-display text-lg text-cohere-ink">
        {t("decisionIdleTitle")}
      </h3>
      <p className="mt-1 text-sm leading-relaxed text-cohere-body-muted">
        {collecting ? t("decisionCollectingBody") : t("decisionIdleBody")}
      </p>
    </div>
  );
}
