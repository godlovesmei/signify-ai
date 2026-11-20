"use client";

import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Video,
} from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { WordApiError, wordErrorKey, type WordPredictionResponse } from "@/lib/words/wordApi";
import type { WordDroppedSegmentNotice, WordFailedAttempt } from "@/lib/words/wordStreamController";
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
        className="rounded-md border border-[var(--color-error)]/40 bg-[var(--color-card-bg)] p-5 text-[var(--color-text-primary)]"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-[var(--color-error)]" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--color-error)]">
              {t("serviceErrorEyebrow")}
            </p>
            <h2 className="text-lg font-medium">{t("serviceErrorTitle")}</h2>
            <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">
              {t(`serviceErrors.${knownKey}`)}
            </p>
            <p className="font-mono text-[11px] text-[var(--color-text-muted)]">
              attempt: {failedAttempt.attemptId.slice(0, 8)}
            </p>
            <div className="flex flex-wrap gap-2 pt-2">
              {failedAttempt.retryable && (
                <Button type="button" variant="primary" size="sm" onClick={onRetryFailed}>
                  <RotateCcw className="size-4" />
                  {t("retrySameAttempt")}
                </Button>
              )}
              {errKey === "contractMismatch" && (
                <Button type="button" variant="outline" size="sm" onClick={onReloadConfig}>
                  <RefreshCw className="size-4" />
                  {t("reloadConfig")}
                </Button>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={onDismissFailed}>
                {t("dismissAttempt")}
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (lastDroppedSegment) {
    const reasonKey = KNOWN_INVALID_REASONS.has(lastDroppedSegment.reason)
      ? lastDroppedSegment.reason
      : "default";

    return (
      <div
        role="status"
        className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-tertiary)] p-5 text-[var(--color-text-on-surface-tertiary)]"
      >
        <p className="font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--color-action)]">
          {t("invalidInputEyebrow")}
        </p>
        <h2 className="mt-1.5 text-lg font-medium">{t("invalidInputTitle")}</h2>
        <p className="mt-1.5 text-sm leading-relaxed">{t(`invalidReasons.${reasonKey}`)}</p>
      </div>
    );
  }

  if (latestPrediction?.decision === "INVALID_INPUT") {
    const reason = latestPrediction.reason ?? "default";
    const reasonKey = KNOWN_INVALID_REASONS.has(reason) ? reason : "default";
    return (
      <div
        role="status"
        className="rounded-md border border-[var(--color-border)] bg-[var(--color-bg-tertiary)] p-5 text-[var(--color-text-on-surface-tertiary)]"
      >
        <p className="font-mono text-[11px] uppercase tracking-[0.04em] text-[var(--color-action)]">
          {t("invalidInputEyebrow")}
        </p>
        <h2 className="mt-1.5 text-lg font-medium">{t("invalidInputTitle")}</h2>
        <p className="mt-1.5 text-sm leading-relaxed">{t(`invalidReasons.${reasonKey}`)}</p>
      </div>
    );
  }

  if (latestPrediction?.decision === "RECOGNIZED" && latestPrediction.label) {
    const confidencePct = Math.round((latestPrediction.confidence ?? 0) * 100);
    return (
      <AnimatePresence mode="wait">
        <motion.div
          key={latestPrediction.event_id}
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          className="rounded-md bg-cohere-green p-5 text-white sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.04em] text-emerald-200">
              <CheckCircle2 className="size-3.5" />
              {t("recognizedEyebrow")}
            </span>
            <span className="rounded-full border border-white/25 bg-white/10 px-2.5 py-0.5 font-mono text-[10px] text-white/90">
              {t(
                latestPrediction.release_stage === "validated"
                  ? "policyValidated"
                  : "policyExperimental",
              )}
            </span>
          </div>

          <h2
            data-word-recognized-label
            className="mt-3 font-display text-4xl leading-none tracking-[-0.02em] text-white sm:text-5xl"
          >
            {latestPrediction.label}
          </h2>

          {/* Confidence + Margin metrics */}
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/15 pt-4">
            <div>
              <div className="flex items-center justify-between font-mono text-[11px] text-white/75">
                <span>{t("confidenceLabel")}</span>
                <span className="tabular-nums text-white">
                  {formatPct(latestPrediction.confidence)}
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full bg-white transition-[width] duration-300"
                  style={{ width: `${confidencePct}%` }}
                />
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between font-mono text-[11px] text-white/75">
                <span>{t("marginLabel")}</span>
                <span className="tabular-nums text-white">
                  {formatPct(latestPrediction.margin)}
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/20">
                <div
                  className="h-full bg-emerald-200 transition-[width] duration-300"
                  style={{ width: `${Math.round((latestPrediction.margin ?? 0) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          {latestPrediction.top_k.length > 1 && (
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] uppercase text-white/70">
                {t("topCandidates")}:
              </span>
              {latestPrediction.top_k.map((item) => (
                <span
                  key={item.label}
                  className="rounded-sm border border-white/20 bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white"
                >
                  {item.label} {Math.round(item.confidence * 100)}%
                </span>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-3">
            <span className="font-mono text-[11px] text-white/75">
              {t(`streamStates.${segmenterState}`)}
            </span>
            <Button
              type="button"
              variant="outlineOnDark"
              size="xs"
              onClick={() =>
                onContribute({
                  eventId: latestPrediction.event_id,
                  word: latestPrediction.label ?? undefined,
                })
              }
            >
              <Video className="size-3.5" />
              {t("reportWrong")}
            </Button>
          </div>
        </motion.div>
      </AnimatePresence>
    );
  }

  if (latestPrediction?.decision === "UNRECOGNIZED") {
    const topGuess = latestPrediction.top_k[0]?.label;
    return (
      <div className="rounded-md border border-cohere-hairline bg-cohere-stone p-5 text-cohere-ink sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-cohere-primary px-3 py-1 font-mono text-[11px] uppercase tracking-[0.03em] text-[#ff8a70]">
            <HelpCircle className="size-3.5" />
            {t("unrecognizedEyebrow")}
          </span>
          <span className="font-mono text-[11px] text-cohere-body-muted">
            {t("confidenceLabel")}: {formatPct(latestPrediction.confidence)}
          </span>
        </div>

        <h2 className="mt-3 text-xl font-medium text-cohere-ink">{t("unrecognizedTitle")}</h2>
        <p className="mt-1.5 text-sm leading-relaxed text-cohere-body-muted">
          {t("unrecognizedBody")}
        </p>

        {latestPrediction.top_k.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[10px] uppercase text-cohere-body-muted">
              {t("topCandidates")}:
            </span>
            {latestPrediction.top_k.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() =>
                  onContribute({ eventId: latestPrediction.event_id, word: item.label })
                }
                className="rounded-sm border border-cohere-hairline bg-cohere-canvas px-2 py-0.5 font-mono text-[11px] text-cohere-ink transition-colors hover:border-cohere-ink"
              >
                {item.label} {Math.round(item.confidence * 100)}%
              </button>
            ))}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-cohere-hairline pt-4">
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() =>
              onContribute({
                eventId: latestPrediction.event_id,
                word: topGuess,
              })
            }
          >
            <Video className="size-4" />
            {topGuess
              ? t("contributeWithGuess", { word: topGuess })
              : t("contributeWord")}
          </Button>
          <span className="text-xs font-medium text-cohere-body-muted">{t("repeatHint")}</span>
        </div>
      </div>
    );
  }

  // Idle / Waiting / Collecting neutral state
  const collecting = cameraActive && segmenterState === "COLLECTING";
  return (
    <div
      className={cn(
        "rounded-md border p-5 transition-colors sm:p-6",
        collecting
          ? "border-cohere-ink bg-cohere-stone"
          : "border-dashed border-cohere-hairline bg-cohere-stone/60",
      )}
    >
      <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.04em] text-cohere-body-muted">
        <Sparkles className="size-3.5" />
        <span>
          {isPredicting
            ? t("streamStates.PREDICTING")
            : cameraActive
              ? t(`streamStates.${segmenterState}`)
              : t("decisionIdleTitle")}
        </span>
      </div>
      <h2 className="mt-2 text-lg font-medium text-cohere-ink">{t("decisionIdleTitle")}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-cohere-body-muted">
        {collecting ? t("decisionCollectingBody") : t("decisionIdleBody")}
      </p>
    </div>
  );
}
