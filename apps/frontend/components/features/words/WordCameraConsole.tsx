"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Camera,
  CameraOff,
  Cpu,
  FlipHorizontal,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  ShieldAlert,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import type { SegmenterState } from "@/lib/words/wordSegmenter";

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

export interface WordCameraConsoleProps {
  phase: WordCameraPhase;
  segmenterState: SegmenterState;
  isPredicting: boolean;
  hasPendingSegment: boolean;
  activeSegmentFrames: number;
  droppedWhileExtracting: number;
  runtimeKind: "worker" | "main" | null;
  isMirrored: boolean;
  hasMultipleCameras: boolean;
  serviceReady: boolean;
  liveLandmarks: LiveLandmarksOverlay | null;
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

function countObservedHandPoints(mask: Uint8Array): { hasHands: boolean; hasShoulders: boolean } {
  let left = 0;
  let right = 0;
  for (let i = 0; i < 21; i += 1) {
    left += mask[i];
    right += mask[21 + i];
  }
  return {
    hasHands: Math.max(left, right) >= 10,
    hasShoulders: mask[43] === 1 && mask[44] === 1,
  };
}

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
      {/* Shoulders & upper arms */}
      {POSE_CONNECTIONS.map(([a, b]) =>
        mask[a] && mask[b] ? (
          <line
            key={`pose-${a}-${b}`}
            x1={xAt(a)}
            y1={yAt(a)}
            x2={xAt(b)}
            y2={yAt(b)}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth={0.45}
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
            r={0.85}
            fill="rgba(255,255,255,0.85)"
          />
        ) : null,
      )}

      {/* Left hand (0..20) & Right hand (21..41) */}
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
                strokeWidth={0.42}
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
                r={idx === 0 ? 0.9 : 0.6}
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
      droppedWhileExtracting,
      runtimeKind,
      isMirrored,
      hasMultipleCameras,
      serviceReady,
      liveLandmarks,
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
    const [isFullscreen, setIsFullscreen] = useState(false);

    useImperativeHandle(ref, () => ({
      get videoElement() {
        return videoRef.current;
      },
    }));

    useEffect(() => {
      const handleFullscreenChange = () =>
        setIsFullscreen(Boolean(document.fullscreenElement));
      document.addEventListener("fullscreenchange", handleFullscreenChange);
      return () =>
        document.removeEventListener("fullscreenchange", handleFullscreenChange);
    }, []);

    const toggleFullscreen = () => {
      if (!document.fullscreenElement) {
        void sectionRef.current?.requestFullscreen?.().catch(() => undefined);
      } else {
        void document.exitFullscreen?.().catch(() => undefined);
      }
    };

    const isActive = phase === "active";
    const isLoading = phase === "requesting" || phase === "loading-extractor";
    const isError = phase === "error-permission" || phase === "error-device";
    const isCollecting = isActive && segmenterState === "COLLECTING";

    const observation = liveLandmarks
      ? countObservedHandPoints(liveLandmarks.mask)
      : { hasHands: false, hasShoulders: false };

    const streamStateLabel = isPredicting
      ? t("streamStates.PREDICTING")
      : t(`streamStates.${segmenterState}`);

    return (
      <section
        ref={sectionRef}
        aria-label={t("cameraLabel")}
        className="relative flex flex-col overflow-hidden rounded-md border border-white/10 bg-cohere-primary text-white sm:rounded-lg lg:rounded-[22px]"
      >
        {/* Console telemetry header */}
        <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className={cn(
                "size-2 shrink-0 rounded-full transition-colors",
                isCollecting
                  ? "bg-cohere-coral"
                  : isActive
                    ? "bg-emerald-400"
                    : "bg-white/25",
                isCollecting && !reduceMotion && "animate-pulse",
              )}
            />
            <span className="truncate font-mono text-[10px] uppercase tracking-[0.04em] text-white/75 sm:text-[11px]">
              {t("cameraHeader")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {runtimeKind && (
              <span className="hidden items-center gap-1 rounded-sm border border-white/15 bg-white/5 px-2 py-0.5 font-mono text-[10px] text-white/75 sm:inline-flex">
                <Cpu className="size-3" />
                {t(runtimeKind === "worker" ? "workerBadge" : "mainThreadBadge")}
              </span>
            )}
            <Button
              type="button"
              variant="ghostOnDark"
              size="icon-xs"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? t("exitFullscreen") : t("enterFullscreen")}
            >
              {isFullscreen ? (
                <Minimize2 className="size-3.5" />
              ) : (
                <Maximize2 className="size-3.5" />
              )}
            </Button>
          </div>
        </div>

        {/* Camera viewport: 4:3 object-contain prevents cropping shoulders/hands on mobile */}
        <div
          className={cn(
            "relative m-1 aspect-[4/3] overflow-hidden rounded-sm border bg-black/40 transition-colors duration-300 sm:m-1.5",
            isCollecting
              ? "border-cohere-coral/70"
              : isActive
                ? "border-emerald-400/35"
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

          {isActive && liveLandmarks && (
            <LandmarkSkeletonOverlay overlay={liveLandmarks} isMirrored={isMirrored} />
          )}

          {/* Live HUD badges */}
          {isActive && (
            <div className="pointer-events-none absolute inset-x-2.5 top-2.5 z-20 flex flex-wrap items-start justify-between gap-2 sm:inset-x-3.5 sm:top-3.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  role="status"
                  aria-live="polite"
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.03em] backdrop-blur-sm sm:text-[11px]",
                    isCollecting
                      ? "border-cohere-coral/60 bg-cohere-primary/85 text-[#ffad9b]"
                      : isPredicting
                        ? "border-sky-300/45 bg-cohere-primary/85 text-sky-200"
                        : "border-white/20 bg-cohere-primary/75 text-white",
                  )}
                >
                  {isCollecting ? (
                    <Sparkles className="size-3" />
                  ) : isPredicting ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : null}
                  {streamStateLabel}
                </span>

                {hasPendingSegment && (
                  <span className="rounded-full border border-white/20 bg-cohere-primary/80 px-2.5 py-1 font-mono text-[10px] text-white/85 backdrop-blur-sm">
                    {t("pendingQueueNotice")}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-sm border px-2 py-0.5 font-mono text-[10px] backdrop-blur-sm",
                    observation.hasHands
                      ? "border-emerald-400/50 bg-cohere-green/80 text-white"
                      : "border-white/15 bg-black/50 text-white/60",
                  )}
                >
                  <Hand className="size-3" />
                  {t("handsVisible")}
                </span>
                <span
                  className={cn(
                    "hidden items-center gap-1 rounded-sm border px-2 py-0.5 font-mono text-[10px] backdrop-blur-sm sm:inline-flex",
                    observation.hasShoulders
                      ? "border-emerald-400/50 bg-cohere-green/80 text-white"
                      : "border-white/15 bg-black/50 text-white/60",
                  )}
                >
                  <UserCheck className="size-3" />
                  {t("shouldersVisible")}
                </span>
              </div>
            </div>
          )}

          {/* Frame telemetry bottom overlay */}
          {isActive && (isCollecting || droppedWhileExtracting > 0) && (
            <div className="pointer-events-none absolute inset-x-3 bottom-2.5 z-20 flex items-center justify-between gap-2 font-mono text-[10px] text-white/80">
              <span>
                {isCollecting ? t("segmentFrames", { count: activeSegmentFrames }) : ""}
              </span>
              {droppedWhileExtracting > 0 && (
                <span className="rounded-sm bg-black/60 px-2 py-0.5 text-white/75">
                  {t("droppedFrames", { count: droppedWhileExtracting })}
                </span>
              )}
            </div>
          )}

          {/* Idle / Loading / Error overlays */}
          <AnimatePresence mode="wait">
            {!isActive && (
              <motion.div
                key={phase}
                initial={reduceMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduceMotion ? undefined : { opacity: 0 }}
                transition={{ duration: 0.22 }}
                className="absolute inset-0 z-30 flex items-center justify-center bg-cohere-primary p-5 text-center sm:p-8"
              >
                {phase === "idle" && (
                  <div className="flex max-w-sm flex-col items-center gap-4">
                    <div className="flex size-14 items-center justify-center rounded-sm border border-white/15 bg-white/5 sm:size-16">
                      <Camera className="size-6 text-white/70" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-base font-medium text-white">
                        {t("startCameraTitle")}
                      </h2>
                      <p className="text-xs leading-relaxed text-white/65 sm:text-sm">
                        {t("startCameraBody")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="onDark"
                      size="sm"
                      disabled={!serviceReady}
                      onClick={onStartCamera}
                    >
                      <Camera className="size-4" />
                      {t("enableCamera")}
                    </Button>
                  </div>
                )}

                {isLoading && (
                  <div className="flex flex-col items-center gap-3">
                    <Loader2 className="size-7 animate-spin text-white/75" />
                    <p className="font-mono text-xs text-white/75">
                      {t("preparingExtractor")}
                    </p>
                  </div>
                )}

                {isError && (
                  <div className="flex max-w-sm flex-col items-center gap-4">
                    <div className="flex size-14 items-center justify-center rounded-full border border-red-400/30 bg-red-500/10">
                      <ShieldAlert className="size-6 text-[#ff8a70]" />
                    </div>
                    <div className="space-y-1.5">
                      <h2 className="text-base font-medium text-white">
                        {phase === "error-permission"
                          ? t("permissionDenied")
                          : t("cameraMissing")}
                      </h2>
                      <p className="text-xs leading-relaxed text-white/65 sm:text-sm">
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
                    >
                      {t("enableCamera")}
                    </Button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Footer controls */}
        {isActive && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-3 py-2.5 sm:px-4">
            <Button
              type="button"
              variant="outlineOnDark"
              size="sm"
              onClick={onStopCamera}
            >
              <CameraOff className="size-4" />
              {t("stopCamera")}
            </Button>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghostOnDark"
                size="xs"
                onClick={onToggleMirror}
                aria-pressed={isMirrored}
                className="border border-white/15 text-white/85"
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
                className="border border-white/15 text-white/85"
              >
                <FlipHorizontal className="size-4" />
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
