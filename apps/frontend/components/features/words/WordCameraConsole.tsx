"use client";

import { forwardRef, useImperativeHandle, useRef } from "react";
import { useTranslations } from "next-intl";
import {
  Camera,
  CameraOff,
  Check,
  FlipHorizontal,
  Loader2,
  Maximize2,
  Minimize2,
  ShieldAlert,
  Target,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/Button";
import { useFullscreen } from "@/hooks/useFullscreen";
import { cn } from "@/lib/utils";
import { observeHandAndShoulders, type SegmenterState } from "@/lib/words/wordSegmenter";

export type WordCameraPhase =
  | "idle"
  | "requesting"
  | "loading-extractor"
  | "active"
  | "error-permission"
  | "error-device";

export interface LiveLandmarksOverlay {
  landmarks: Float32Array;
  mask: Uint8Array;
}

export interface WordLiveCaption {
  id: string;
  kind: "recognized" | "unrecognized" | "invalid";
  word?: string;
  confidence?: number;
  matchedTarget?: boolean;
}

export interface WordCameraConsoleProps {
  phase: WordCameraPhase;
  segmenterState: SegmenterState;
  isPredicting: boolean;
  hasPendingSegment: boolean;
  activeSegmentFrames: number;
  isMirrored: boolean;
  hasMultipleCameras: boolean;
  serviceReady: boolean;
  liveLandmarks: LiveLandmarksOverlay | null;
  showLandmarks?: boolean;
  showScanline?: boolean;
  liveCaption?: WordLiveCaption | null;
  justRecognized?: boolean;
  practiceTargetWord?: string | null;
  onClearPracticeTarget?: () => void;
  onStartCamera: () => void;
  onStopCamera: () => void;
  onToggleMirror: () => void;
  onFlipCamera: () => void;
}

export interface WordCameraConsoleHandle {
  videoElement: HTMLVideoElement | null;
}

const HAND_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const POSE_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [43, 44],
  [43, 45],
  [45, 47],
  [44, 46],
  [46, 48],
];

function LandmarkSkeletonOverlay({
  overlay,
  isMirrored,
}: {
  overlay: LiveLandmarksOverlay;
  isMirrored: boolean;
}) {
  const { landmarks, mask } = overlay;
  const xAt = (idx: number) => {
    const raw = landmarks[idx * 2];
    return (isMirrored ? 1 - raw : raw) * 100;
  };
  const yAt = (idx: number) => landmarks[idx * 2 + 1] * 100;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 h-full w-full"
    >
      {POSE_CONNECTIONS.map(([a, b]) =>
        mask[a] && mask[b] ? (
          <line
            key={`pose-${a}-${b}`}
            x1={xAt(a)}
            y1={yAt(a)}
            x2={xAt(b)}
            y2={yAt(b)}
            stroke="rgba(255,255,255,0.42)"
            strokeWidth={0.42}
            strokeLinecap="round"
          />
        ) : null,
      )}
      {[42, 43, 44, 45, 46, 47, 48].map((idx) =>
        mask[idx] ? (
          <circle
            key={`pose-pt-${idx}`}
            cx={xAt(idx)}
            cy={yAt(idx)}
            r={0.8}
            fill="rgba(255,255,255,0.82)"
          />
        ) : null,
      )}

      {[
        { offset: 0, stroke: "rgba(110, 231, 183, 0.85)", fill: "#6ee7b7" },
        { offset: 21, stroke: "rgba(147, 197, 253, 0.85)", fill: "#93c5fd" },
      ].map(({ offset, stroke, fill }) => (
        <g key={`hand-${offset}`}>
          {HAND_CONNECTIONS.map(([a, b]) =>
            mask[offset + a] && mask[offset + b] ? (
              <line
                key={`edge-${offset}-${a}-${b}`}
                x1={xAt(offset + a)}
                y1={yAt(offset + a)}
                x2={xAt(offset + b)}
                y2={yAt(offset + b)}
                stroke={stroke}
                strokeWidth={0.4}
                strokeLinecap="round"
              />
            ) : null,
          )}
          {Array.from({ length: 21 }, (_, idx) =>
            mask[offset + idx] ? (
              <circle
                key={`pt-${offset}-${idx}`}
                cx={xAt(offset + idx)}
                cy={yAt(offset + idx)}
                r={idx === 0 ? 0.88 : 0.58}
                fill={fill}
              />
            ) : null,
          )}
        </g>
      ))}
    </svg>
  );
}

const WordCameraConsole = forwardRef<WordCameraConsoleHandle, WordCameraConsoleProps>(
  (
    {
      phase,
      segmenterState,
      isPredicting,
      hasPendingSegment,
      activeSegmentFrames,
      isMirrored,
      hasMultipleCameras,
      serviceReady,
      liveLandmarks,
      showLandmarks = true,
      showScanline = true,
      liveCaption = null,
      justRecognized = false,
      practiceTargetWord = null,
      onClearPracticeTarget,
      onStartCamera,
      onStopCamera,
      onToggleMirror,
      onFlipCamera,
    },
    ref,
  ) => {
    const t = useTranslations("workspace.words");
    const reduceMotion = useReducedMotion();
    const videoRef = useRef<HTMLVideoElement>(null);
    const sectionRef = useRef<HTMLElement>(null);
    const { isFullscreen, toggleFullscreen } = useFullscreen(sectionRef);

    useImperativeHandle(ref, () => ({
      get videoElement() {
        return videoRef.current;
      },
    }));

    const isActive = phase === "active";
    const isLoading = phase === "requesting" || phase === "loading-extractor";
    const isError = phase === "error-permission" || phase === "error-device";
    const isCollecting = isActive && segmenterState === "COLLECTING";

    const observation = liveLandmarks
      ? observeHandAndShoulders(liveLandmarks.mask)
      : { hasHands: false, hasShoulders: false };

    const activeStep = !isActive
      ? 0
      : justRecognized
        ? 4
        : isPredicting
          ? 3
          : isCollecting
            ? 2
            : 1;

    const captureProgressPct = Math.min(
      100,
      Math.max(12, Math.round((activeSegmentFrames / 30) * 100)),
    );

    const streamPhaseLabel = justRecognized
      ? t("phaseAdded")
      : isPredicting
        ? t("streamStates.PREDICTING")
        : t(`streamStates.${segmenterState}`);

    const steps = [
      { id: 1, num: "01", label: t("steps.ready") },
      { id: 2, num: "02", label: t("steps.capturing") },
      { id: 3, num: "03", label: t("steps.matching") },
      { id: 4, num: "04", label: t("steps.added") },
    ] as const;

    return (
      <section
        ref={sectionRef}
        aria-label={t("cameraLabel")}
        className="@container relative flex flex-col overflow-hidden rounded-[22px] border border-white/10 bg-[#17171c] text-white"
      >
        {/* Product window top bar */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="size-2 rounded-full bg-white/25" />
              <span className="size-2 rounded-full bg-white/25" />
              <span className="size-2 rounded-full bg-white/25" />
            </div>
            <span className="truncate font-mono text-[10px] uppercase tracking-[0.06em] text-white/80 sm:text-[11px]">
              {t("cameraPreviewHeader")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {isActive && (
              <>
                <span
                  className={cn(
                    "hidden items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors sm:inline-flex",
                    observation.hasShoulders
                      ? "bg-[#003c33] text-[#edfce9]"
                      : "bg-white/[0.06] text-white/80",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      observation.hasShoulders ? "bg-emerald-300" : "bg-white/40",
                    )}
                  />
                  {t("shouldersReady")}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                    observation.hasHands
                      ? "bg-[#003c33] text-[#edfce9]"
                      : "bg-white/[0.06] text-white/80",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-1.5 rounded-full",
                      observation.hasHands ? "bg-emerald-300" : "bg-white/40",
                    )}
                  />
                  {t("handsReady")}
                </span>
              </>
            )}

            <Button
              type="button"
              variant="ghostOnDark"
              size="icon-xs"
              onClick={toggleFullscreen}
              className="size-11 sm:size-8"
              aria-label={isFullscreen ? t("exitFullscreen") : t("enterFullscreen")}
            >
              {isFullscreen ? (
                <Minimize2 className="size-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="size-3.5" aria-hidden="true" />
              )}
            </Button>
          </div>
        </div>

        {/* Camera viewport */}
        <div
          className={cn(
            "relative m-2 aspect-[4/3] overflow-hidden rounded-[14px] border bg-black/50 transition-colors duration-300 sm:m-2.5",
            justRecognized
              ? "border-emerald-400/60"
              : isCollecting
                ? "border-cohere-coral/70"
                : isActive
                  ? "border-white/15"
                  : "border-white/10",
          )}
        >
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            aria-hidden="true"
            className={cn(
              "h-full w-full object-contain transition-opacity duration-300",
              isMirrored && "-scale-x-100",
              isActive ? "opacity-100" : "opacity-0",
            )}
          />

          {/* Subtle shoulder alignment silhouette when active and shoulders not yet framed */}
          {isActive && !observation.hasShoulders && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-end justify-center pb-5"
            >
              <div className="flex flex-col items-center gap-2 opacity-35">
                <div className="h-16 w-14 rounded-full border border-dashed border-white/55" />
                <div className="h-24 w-48 rounded-t-[48px] border-x border-t border-dashed border-white/55 sm:w-56" />
              </div>
            </div>
          )}

          {/* Optional scanline sweep */}
          {isActive && showScanline && !reduceMotion && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden motion-reduce:hidden"
            >
              <div className="h-full w-full animate-[word-scanline_3.8s_ease-in-out_infinite]">
                <div className="h-px w-full bg-gradient-to-r from-transparent via-emerald-300/45 to-transparent" />
              </div>
            </div>
          )}

          {/* Optional MediaPipe landmark skeleton */}
          {isActive && showLandmarks && liveLandmarks && (
            <LandmarkSkeletonOverlay overlay={liveLandmarks} isMirrored={isMirrored} />
          )}

          {/* Top HUD: compact phase pill + optional practice target */}
          {isActive && (
            <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[10px] uppercase tracking-[0.04em] backdrop-blur-md sm:text-[11px]",
                    justRecognized
                      ? "border-emerald-400/50 bg-[#003c33]/90 text-[#edfce9]"
                      : isCollecting
                        ? "border-cohere-coral/60 bg-[#17171c]/85 text-[#ffad9b]"
                        : isPredicting
                          ? "border-sky-300/45 bg-[#17171c]/85 text-sky-200"
                          : "border-white/15 bg-[#17171c]/75 text-white/90",
                  )}
                >
                  {isPredicting ? (
                    <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                  ) : justRecognized ? (
                    <Check className="size-3 text-emerald-300" aria-hidden="true" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "size-1.5 rounded-full",
                        isCollecting
                          ? "bg-cohere-coral"
                          : "bg-emerald-400",
                        isCollecting && !reduceMotion && "animate-pulse",
                      )}
                    />
                  )}
                  {streamPhaseLabel}
                </span>

                {hasPendingSegment && (
                  <span className="rounded-full border border-white/15 bg-[#17171c]/80 px-2.5 py-1 font-mono text-[10px] text-white/80 backdrop-blur-md">
                    {t("pendingQueueNotice")}
                  </span>
                )}
              </div>

              {practiceTargetWord && (
                <div className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-[#17171c]/85 py-1 pr-1.5 pl-2.5 text-xs text-white backdrop-blur-md">
                  <Target className="size-3 text-[#ffad9b]" aria-hidden="true" />
                  <span className="font-mono text-[10px] text-white/70">
                    {t("practiceTargetPrefix")}
                  </span>
                  <span className="font-display text-xs font-medium text-white">
                    {practiceTargetWord}
                  </span>
                  {onClearPracticeTarget && (
                    <button
                      type="button"
                      onClick={onClearPracticeTarget}
                      aria-label={t("vocabClearTarget")}
                      className="flex size-6 items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Bottom-center Live Caption Overlay Pill */}
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center"
          >
            <AnimatePresence mode="wait">
              {isActive && liveCaption && (
                <motion.div
                  key={liveCaption.id}
                  initial={reduceMotion ? false : { opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={reduceMotion ? undefined : { opacity: 0, y: 6 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className={cn(
                    "inline-flex max-w-[94%] items-center gap-2 rounded-full border px-4 py-2 text-xs shadow-lg backdrop-blur-md sm:px-5 sm:py-2.5 sm:text-sm",
                    liveCaption.kind === "recognized"
                      ? "border-emerald-300/60 bg-[#003c33]/95 text-[#edfce9]"
                      : liveCaption.kind === "unrecognized"
                        ? "border-cohere-coral/60 bg-[#17171c]/92 text-white"
                        : "border-sky-300/45 bg-[#17171c]/92 text-sky-100",
                  )}
                >
                  {liveCaption.kind === "recognized" && liveCaption.word ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="flex size-5 shrink-0 items-center justify-center rounded-full bg-emerald-300/25 text-emerald-200 sm:size-6"
                      >
                        <Check className="size-3.5" />
                      </span>
                      <span className="truncate font-display text-lg font-medium tracking-[-0.01em] text-white sm:text-xl">
                        {liveCaption.word}
                      </span>
                      {typeof liveCaption.confidence === "number" &&
                        Number.isFinite(liveCaption.confidence) && (
                          <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] tabular-nums text-emerald-100 sm:text-[11px]">
                            {Math.round(liveCaption.confidence * 100)}%
                          </span>
                        )}
                      <span className="hidden text-xs text-emerald-100/85 sm:inline">
                        ·{" "}
                        {liveCaption.matchedTarget
                          ? t("liveCaptionMatched")
                          : t("liveCaptionAdded")}
                      </span>
                    </>
                  ) : liveCaption.kind === "unrecognized" ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full bg-cohere-coral"
                      />
                      <span className="truncate text-white/90">
                        {t("liveCaptionUncertain")}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        aria-hidden="true"
                        className="size-2 shrink-0 rounded-full bg-sky-300"
                      />
                      <span className="truncate text-sky-100/90">
                        {t("liveCaptionInvalid")}
                      </span>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Idle / Loading / Error overlays */}
          <AnimatePresence mode="wait">
            {!isActive && (
              <motion.div
                key={phase}
                initial={reduceMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="absolute inset-0 z-30 flex items-center justify-center bg-[#17171c] p-4 text-center sm:p-6"
              >
                {phase === "idle" && (
                  <div className="flex max-w-sm flex-col items-center gap-3 sm:gap-4">
                    <div className="flex size-12 items-center justify-center rounded-[14px] border border-white/15 bg-white/[0.04] sm:size-14">
                      <Camera className="size-5 text-white/75 sm:size-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="font-display text-base text-white sm:text-xl">
                        {t("startCameraTitle")}
                      </h2>
                      <p className="text-xs leading-relaxed text-white/80 sm:text-sm">
                        {t("startCameraBody")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="onDark"
                      size="sm"
                      disabled={!serviceReady}
                      onClick={onStartCamera}
                      className="min-h-11 sm:min-h-9"
                    >
                      <Camera className="size-4" aria-hidden="true" />
                      {t("enableCamera")}
                    </Button>
                  </div>
                )}

                {isLoading && (
                  <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
                    <Loader2 className="size-7 animate-spin text-white/80" aria-hidden="true" />
                    <p className="font-mono text-xs text-white/85">
                      {t("preparingExtractor")}
                    </p>
                  </div>
                )}

                {isError && (
                  <div role="alert" className="flex max-w-sm flex-col items-center gap-3 sm:gap-4">
                    <div className="flex size-12 items-center justify-center rounded-full border border-red-400/30 bg-red-500/10 sm:size-14">
                      <ShieldAlert className="size-5 text-[#ff8a70] sm:size-6" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="font-display text-base text-white sm:text-lg">
                        {phase === "error-permission"
                          ? t("permissionDenied")
                          : t("cameraMissing")}
                      </h2>
                      <p className="text-xs leading-relaxed text-white/80 sm:text-sm">
                        {phase === "error-permission"
                          ? t("permissionHelp")
                          : t("cameraMissingHelp")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outlineOnDark"
                      size="sm"
                      disabled={!serviceReady}
                      onClick={onStartCamera}
                      className="min-h-11 sm:min-h-9"
                    >
                      {t("enableCamera")}
                    </Button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Integrated 4-Step Automatic Segmentation Rail (container-aware: compact active caption <460px, full labels >=460px) */}
        <div className="border-t border-white/10 bg-[#121318] px-3 py-2.5 sm:px-4 sm:py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="truncate font-mono text-[10px] uppercase tracking-[0.06em] text-white/80">
              <span className="@[460px]:hidden">
                {activeStep > 0
                  ? `${steps[activeStep - 1].num} · ${steps[activeStep - 1].label}`
                  : t("segmentationFlowTitle")}
              </span>
              <span className="hidden @[460px]:inline">{t("segmentationFlowTitle")}</span>
            </span>
            <span className="shrink-0 text-[11px] text-white/75">
              {isCollecting ? (
                <span className="font-mono text-[10px] tabular-nums text-[#ffad9b] @[460px]:hidden">
                  {activeSegmentFrames}f
                </span>
              ) : null}
              <span className="hidden @[540px]:inline">{t("segmentationFlowHint")}</span>
            </span>
          </div>

          <ol className="grid grid-cols-4 gap-1.5 @[460px]:gap-2">
            {steps.map((step) => {
              const isCurrent = activeStep === step.id;
              const isCompleted = activeStep > step.id;
              const isCaptureStep = step.id === 2 && isCurrent;
              const isSuccessStep = step.id === 4 && isCurrent;

              return (
                <li
                  key={step.id}
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "relative overflow-hidden rounded-[8px] border px-2 py-1.5 transition-colors duration-200 @[460px]:rounded-[10px] @[460px]:px-2.5 @[460px]:py-2",
                    isSuccessStep
                      ? "border-emerald-400/50 bg-[#003c33]/75 text-[#edfce9]"
                      : isCaptureStep
                        ? "border-cohere-coral/60 bg-cohere-coral/15 text-white"
                        : isCurrent
                          ? "border-white/30 bg-white/10 text-white"
                          : isCompleted
                            ? "border-white/15 bg-white/[0.04] text-white/85"
                            : "border-white/10 bg-white/[0.03] text-white/75",
                  )}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] tabular-nums text-current">
                      {step.num}
                    </span>
                    {isCaptureStep && (
                      <span className="hidden font-mono text-[10px] tabular-nums text-[#ffad9b] @[460px]:inline">
                        {activeSegmentFrames}f
                      </span>
                    )}
                    {isSuccessStep && (
                      <Check className="size-3 text-emerald-300" aria-hidden="true" />
                    )}
                  </div>
                  <p className="sr-only @[460px]:not-sr-only @[460px]:mt-1 @[460px]:truncate @[460px]:text-xs @[460px]:font-medium">
                    {step.label}
                  </p>

                  {isCaptureStep && (
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-white/15 @[460px]:mt-1.5">
                      <div
                        className="h-full w-full origin-left rounded-full bg-cohere-coral transition-transform duration-150"
                        style={{ transform: `scaleX(${captureProgressPct / 100})` }}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        {/* Camera Controls Footer */}
        {isActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-3.5 py-2.5 sm:px-4">
            <Button
              type="button"
              variant="outlineOnDark"
              size="sm"
              onClick={onStopCamera}
              className="min-h-11 sm:min-h-9"
            >
              <CameraOff className="size-4" aria-hidden="true" />
              {t("stopCamera")}
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghostOnDark"
                size="xs"
                onClick={onToggleMirror}
                aria-pressed={isMirrored}
                className="min-h-11 rounded-full border border-white/15 px-3 text-white/85 sm:min-h-8"
              >
                {t(isMirrored ? "mirrorOn" : "mirrorOff")}
              </Button>
              <Button
                type="button"
                variant="ghostOnDark"
                size="icon-sm"
                onClick={onFlipCamera}
                disabled={!hasMultipleCameras}
                aria-label={t("switchCamera")}
                className="size-11 rounded-full border border-white/15 text-white/85 sm:size-9"
              >
                <FlipHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </section>
    );
  },
);

WordCameraConsole.displayName = "WordCameraConsole";
export default WordCameraConsole;
