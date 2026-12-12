"use client";

import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ScanLine,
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
  textScale?: number;
  activeSegmentFrames?: number;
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

function clampPct(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 100)));
}

export default function WordDecisionPanel({
  cameraActive,
  segmenterState,
  isPredicting,
  latestPrediction,
  lastDroppedSegment,
  failedAttempt,
  textScale = 1,
  activeSegmentFrames = 0,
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
  const clampedScale = Math.max(0.85, Math.min(1.3, textScale));

  const liveStreamLabel = isPredicting
    ? t("streamStates.PREDICTING")
    : cameraActive
      ? t(`streamStates.${segmenterState}`)
      : t("decisionStatusEyebrow");

  // 1. Service failure (strictly separated from model decisions)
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
      <section aria-label={t("heroStageLabel")} className="w-full">
        <div
          role="alert"
          className="rounded-[14px] border border-[var(--color-error)]/40 bg-cohere-canvas p-4 text-cohere-ink sm:p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-0.5 size-5 shrink-0 text-[var(--color-error)]"
              aria-hidden="true"
            />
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
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    onClick={onRetryFailed}
                    className="min-h-10 sm:min-h-8"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    {t("retrySameAttempt")}
                  </Button>
                )}
                {errKey === "contractMismatch" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={onReloadConfig}
                    className="min-h-10 sm:min-h-8"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    {t("reloadConfig")}
                  </Button>
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={onDismissFailed}
                  className="min-h-10 sm:min-h-8"
                >
                  {t("dismissAttempt")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // 2. Input quality / framing drop (strictly separated from UNRECOGNIZED, no contribute CTA)
  const invalidReason = lastDroppedSegment
    ? lastDroppedSegment.reason
    : latestPrediction?.decision === "INVALID_INPUT"
      ? (latestPrediction.reason ?? "default")
      : null;

  if (invalidReason !== null) {
    const reasonKey = KNOWN_INVALID_REASONS.has(invalidReason) ? invalidReason : "default";

    return (
      <section aria-label={t("heroStageLabel")} className="w-full">
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-[124px] flex-col justify-center rounded-[14px] border border-cohere-hairline bg-[var(--color-bg-tertiary)] p-4 text-[var(--color-text-on-surface-tertiary)] sm:min-h-[136px] sm:p-5"
        >
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-[var(--color-action)]">
            <ScanLine className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{t("invalidInputEyebrow")}</span>
          </div>
          <h3 className="mt-2 font-display text-xl leading-snug tracking-[-0.015em]">
            {t("invalidInputTitle")}
          </h3>
          <p className="mt-1 text-sm leading-relaxed opacity-85">
            {t(`invalidReasons.${reasonKey}`)}
          </p>
        </div>
      </section>
    );
  }

  // 3. RECOGNIZED — Prominent Hero Word Stage mirroring A-Z immediate legibility
  if (latestPrediction?.decision === "RECOGNIZED" && latestPrediction.label) {
    const confidence = latestPrediction.confidence ?? 0;
    const confidencePct = clampPct(confidence);
    const isHighConfidence = confidence >= 0.85;
    const secondCandidate = latestPrediction.top_k.find(
      (item) => item.label !== latestPrediction.label,
    );
    const minWordPx = Math.round(32 * clampedScale);
    const maxWordPx = Math.round(54 * clampedScale);

    return (
      <section aria-label={t("heroStageLabel")} className="flex w-full flex-col gap-3">
        <span className="sr-only" aria-live="assertive" aria-atomic="true">
          {`${latestPrediction.label} (${confidencePct}%)`}
        </span>

        {/* Architectural Hero Word Stage */}
        <AnimatePresence mode="wait">
          <motion.div
            key={latestPrediction.event_id}
            initial={reduceMotion ? false : { opacity: 0, scale: 0.96, y: 5 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="@container relative overflow-hidden rounded-[14px] border border-[#b9dcb2] bg-[var(--cohere-pale-green)] px-4 py-3.5 text-[var(--cohere-green)] sm:px-5 sm:py-4 dark:border-[#1e5a49] dark:bg-[#0d2a23] dark:text-[#d5fbe3]"
          >
            {/* Stage top strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em]">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                {t("recognizedEyebrow")}
              </span>
              <span className="rounded-full border border-current/20 bg-white/75 px-2.5 py-0.5 font-mono text-[11px] tabular-nums dark:bg-black/30">
                {t(isHighConfidence ? "confidenceHigh" : "confidenceGood")} ·{" "}
                {formatPct(latestPrediction.confidence)}
              </span>
            </div>

            {/* Centerpiece Recognized Word */}
            <div className="flex min-h-[82px] flex-col items-center justify-center py-2.5 text-center sm:min-h-[96px] md:min-h-[104px]">
              <h3
                data-word-recognized-label
                className="max-w-full break-words font-display leading-[1.06] tracking-[-0.025em] text-balance"
                style={{
                  fontSize: `clamp(${minWordPx}px, 12cqi, ${maxWordPx}px)`,
                  fontWeight: 400,
                }}
              >
                {latestPrediction.label}
              </h3>
              <span className="mt-2 inline-flex items-center rounded-full bg-white/65 px-2.5 py-0.5 text-[11px] font-medium opacity-90 dark:bg-black/25">
                {t("recognizedAddedNote")}
              </span>
            </div>
          </motion.div>
        </AnimatePresence>

        {/* Confidence Meter Bar (directly echoing A-Z PredictionBadge) */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-cohere-muted sm:text-[11px]">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  cameraActive && segmenterState === "COLLECTING"
                    ? "bg-cohere-coral"
                    : cameraActive
                      ? "bg-emerald-500"
                      : "bg-cohere-muted/40",
                  cameraActive && segmenterState === "COLLECTING" && !reduceMotion && "animate-pulse",
                )}
              />
              {liveStreamLabel}
            </span>
            <span className="font-mono text-xs tabular-nums text-cohere-ink">
              {confidencePct}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={confidencePct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("confidenceMeterAria", { value: confidencePct })}
            className="h-[2px] w-full overflow-hidden rounded-full bg-cohere-hairline"
          >
            <div
              key={latestPrediction.event_id}
              className="h-full w-full origin-left bg-[var(--cohere-green)] transition-transform duration-500 ease-out dark:bg-emerald-300"
              style={{ transform: `scaleX(${confidencePct / 100})` }}
            />
          </div>
        </div>

        {/* Subordinate Utility Actions: 1-click quick-swap & dataset report */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          {secondCandidate && onReplaceLastWord ? (
            <button
              type="button"
              onClick={() => onReplaceLastWord(secondCandidate.label)}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-cohere-hairline bg-cohere-stone/70 px-3 py-1 text-xs font-medium text-cohere-ink transition-colors hover:border-cohere-ink/35 hover:bg-cohere-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:min-h-8"
            >
              <span>{t("quickSwapPrompt", { word: secondCandidate.label })}</span>
              <span className="font-mono text-[10px] tabular-nums text-cohere-body-muted">
                {Math.round(secondCandidate.confidence * 100)}%
              </span>
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={() =>
              onContribute({
                eventId: latestPrediction.event_id,
                word: latestPrediction.label ?? undefined,
              })
            }
            className="inline-flex min-h-10 items-center gap-1.5 rounded-sm text-xs font-medium text-cohere-body-muted underline decoration-cohere-hairline underline-offset-4 transition-colors hover:text-cohere-ink hover:decoration-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:min-h-8"
          >
            <Video className="size-3.5" aria-hidden="true" />
            {t("reportWrong")}
          </button>
        </div>
      </section>
    );
  }

  // 4. UNRECOGNIZED — Clear Coral Rejection Stage + 1-Click Candidate Confirm
  if (latestPrediction?.decision === "UNRECOGNIZED") {
    const candidates = latestPrediction.top_k.slice(0, 2);
    const topGuess = candidates[0]?.label;
    const confidencePct = clampPct(latestPrediction.confidence);

    return (
      <section aria-label={t("heroStageLabel")} className="w-full">
        <div
          role="status"
          aria-live="polite"
          className="rounded-[14px] border border-cohere-coral/65 bg-cohere-canvas p-4 text-cohere-ink sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-cohere-coral/15 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-cohere-ink dark:text-[#ffad9b]">
              <HelpCircle className="size-3.5 text-cohere-coral" aria-hidden="true" />
              {t("unrecognizedEyebrow")}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-cohere-body-muted">
              {t("confidenceLabel")}: {formatPct(latestPrediction.confidence)}
            </span>
          </div>

          <div className="mt-3 space-y-1">
            <h3 className="font-display text-2xl leading-tight tracking-[-0.02em] text-cohere-ink sm:text-[26px]">
              {t("unrecognizedTitle")}
            </h3>
            <p className="text-sm leading-relaxed text-cohere-body-muted">
              {candidates.length > 0 ? t("unrecognizedConfirmBody") : t("unrecognizedBody")}
            </p>
          </div>

          {/* Confidence track */}
          <div
            role="progressbar"
            aria-valuenow={confidencePct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={t("confidenceMeterAria", { value: confidencePct })}
            className="mt-3 h-[2px] w-full overflow-hidden rounded-full bg-cohere-hairline"
          >
            <div
              className="h-full w-full origin-left bg-cohere-coral/75 transition-transform duration-300"
              style={{ transform: `scaleX(${confidencePct / 100})` }}
            />
          </div>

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
                  className="min-h-11 rounded-full sm:min-h-9"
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
                className="min-h-11 sm:min-h-9"
              >
                {t("repeatHint")}
              </Button>
            )}
          </div>

          {/* Hairline-separated quiet handoff to /contributions/new */}
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-cohere-hairline pt-3">
            <span className="text-xs text-cohere-body-muted">{t("unrecognizedDatasetCue")}</span>
            <button
              type="button"
              onClick={() =>
                onContribute({
                  eventId: latestPrediction.event_id,
                  word: topGuess,
                })
              }
              className="inline-flex min-h-10 items-center gap-1.5 rounded-sm text-xs font-medium text-cohere-ink underline decoration-cohere-hairline underline-offset-4 transition-colors hover:decoration-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:min-h-8"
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
      </section>
    );
  }

  // 5. Calm Standby / Ready / Capturing / Matching Hero Stage (mirrors A-Z architectural anchor)
  const isCollecting = cameraActive && segmenterState === "COLLECTING";
  const capturePct = Math.min(100, Math.max(12, Math.round((activeSegmentFrames / 30) * 100)));

  return (
    <section aria-label={t("heroStageLabel")} className="flex w-full flex-col gap-2.5">
      <div
        className={cn(
          "relative flex min-h-[124px] flex-col justify-between overflow-hidden rounded-[14px] px-4 py-4 transition-colors duration-200 sm:min-h-[144px] sm:px-5 md:min-h-[152px]",
          isPredicting
            ? "border border-cohere-ink/30 bg-cohere-canvas"
            : isCollecting
              ? "border border-cohere-coral/70 bg-cohere-stone/75"
              : "border border-dashed border-cohere-hairline bg-cohere-stone/75",
        )}
      >
        {/* Top micro-status row */}
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.08em] text-cohere-muted">
            {isPredicting ? (
              <Loader2 className="size-3 animate-spin text-cohere-ink" aria-hidden="true" />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  isCollecting
                    ? "bg-cohere-coral"
                    : cameraActive
                      ? "bg-emerald-500"
                      : "bg-cohere-ink/25",
                  isCollecting && !reduceMotion && "animate-pulse",
                )}
              />
            )}
            {cameraActive ? liveStreamLabel : t("heroIdleBadge")}
          </span>

          {isCollecting && (
            <span className="rounded-full bg-cohere-coral/15 px-2 py-0.5 font-mono text-[10px] tabular-nums text-cohere-ink dark:text-[#ffad9b]">
              {activeSegmentFrames}f
            </span>
          )}
        </div>

        {/* Centerpiece prompt */}
        <div className="my-auto flex flex-col items-center justify-center py-2 text-center">
          <h3 className="font-display text-xl leading-snug tracking-[-0.02em] text-cohere-ink sm:text-2xl">
            {isPredicting
              ? t("streamStates.PREDICTING")
              : isCollecting
                ? t("steps.capturing")
                : cameraActive
                  ? t("heroWaitingPrompt")
                  : t("decisionIdleTitle")}
          </h3>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-cohere-body-muted sm:text-[13px]">
            {isCollecting ? t("decisionCollectingBody") : t("decisionIdleBody")}
          </p>
        </div>

        {/* Bottom flush progress bar while capturing motion */}
        {isCollecting ? (
          <div className="h-[2px] w-full overflow-hidden rounded-full bg-cohere-hairline">
            <div
              className="h-full w-full origin-left bg-cohere-coral transition-transform duration-150"
              style={{ transform: `scaleX(${capturePct / 100})` }}
            />
          </div>
        ) : (
          <div className="h-[2px] w-full" aria-hidden="true" />
        )}
      </div>
    </section>
  );
}
