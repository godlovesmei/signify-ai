"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

import { computeAspectPreservingSize } from "@/lib/words/extractorConfig";
import { buildUnavailableAssessment } from "@/lib/dataset/assessmentHeuristics";
import {
  closeBitmapsSafely,
  createContributionAssessmentRuntime,
  type ClipAnalysisOutcome,
  type ContributionAssessmentRuntime,
} from "@/lib/dataset/assessmentRuntime";
import type {
  ClientAssessmentPayload,
  ClipDeviceContext,
  DeviceCategory,
  FacingMode,
  LiveReadinessCue,
} from "@/lib/dataset/assessmentTypes";

export type RecorderPhase = "idle" | "opening" | "ready" | "countdown" | "recording" | "preview";

const LIVE_SAMPLE_INTERVAL_MS = 400;
const RECORD_SAMPLE_INTERVAL_MS = 400;
const MAX_RECORD_SAMPLES = 12;
const LIVE_CUE_DEBOUNCE_MS = 700;
const PREVIEW_ANALYSIS_TIMEOUT_MS = 5000;
const MAX_SAMPLE_WIDTH = 320;
const MAX_SAMPLE_HEIGHT = 240;

export function detectDeviceCategory(): DeviceCategory {
  if (typeof window === "undefined") return "desktop";
  const coarsePointer =
    typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const width = window.innerWidth || 1280;
  if (coarsePointer || width < 768) {
    return width >= 600 && width <= 1024 ? "tablet" : "mobile";
  }
  return "desktop";
}

function generateSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-000000000000";
}

async function captureDownscaledBitmap(video: HTMLVideoElement): Promise<ImageBitmap | null> {
  if (typeof createImageBitmap !== "function") return null;
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height || video.readyState < 2) return null;
  const target = computeAspectPreservingSize(width, height, MAX_SAMPLE_WIDTH, MAX_SAMPLE_HEIGHT);
  if (target) {
    try {
      return await createImageBitmap(video, {
        resizeWidth: target.width,
        resizeHeight: target.height,
        resizeQuality: "medium",
      });
    } catch {
      // Fallback to unresized bitmap when browser lacks resize options.
    }
  }
  try {
    return await createImageBitmap(video);
  } catch {
    return null;
  }
}

export interface UseContributionAssessmentOptions {
  runtimeFactory?: () => ContributionAssessmentRuntime;
  previewTimeoutMs?: number;
  liveIntervalMs?: number;
  recordIntervalMs?: number;
}

export interface UseContributionAssessmentResult {
  recordingSessionId: string;
  liveCue: LiveReadinessCue;
  analyzingPreview: boolean;
  assessment: ClientAssessmentPayload | null;
  isBlankDark: boolean;
  getResolvedOutcome: () => ClipAnalysisOutcome | null;
  awaitAssessment: () => Promise<ClipAnalysisOutcome>;
  resetSession: () => void;
}

export function useContributionAssessment(
  videoRef: RefObject<HTMLVideoElement | null>,
  phase: RecorderPhase,
  recordingKey: unknown,
  facingMode: FacingMode = "user",
  options: UseContributionAssessmentOptions = {},
): UseContributionAssessmentResult {
  const runtimeFactoryRef = useRef(options.runtimeFactory ?? createContributionAssessmentRuntime);
  runtimeFactoryRef.current = options.runtimeFactory ?? createContributionAssessmentRuntime;
  const previewTimeoutMs = options.previewTimeoutMs ?? PREVIEW_ANALYSIS_TIMEOUT_MS;
  const liveIntervalMs = options.liveIntervalMs ?? LIVE_SAMPLE_INTERVAL_MS;
  const recordIntervalMs = options.recordIntervalMs ?? RECORD_SAMPLE_INTERVAL_MS;

  const [recordingSessionId, setRecordingSessionId] = useState<string>(generateSessionId);
  const [liveCue, setLiveCue] = useState<LiveReadinessCue>(null);
  const [analyzingPreview, setAnalyzingPreview] = useState(false);
  const [assessment, setAssessment] = useState<ClientAssessmentPayload | null>(null);
  const [isBlankDark, setIsBlankDark] = useState(false);

  const runtimeRef = useRef<ContributionAssessmentRuntime | null>(null);
  const capturedBitmapsRef = useRef<ImageBitmap[]>([]);
  const pendingPreviewRef = useRef<Promise<ClipAnalysisOutcome> | null>(null);
  const latestOutcomeRef = useRef<ClipAnalysisOutcome | null>(null);
  const generationRef = useRef(0);
  const facingModeRef = useRef<FacingMode>(facingMode);
  facingModeRef.current = facingMode;

  const getDeviceContext = useCallback((): ClipDeviceContext => ({
    category: detectDeviceCategory(),
    facingMode: facingModeRef.current,
  }), []);

  const clearBufferedBitmaps = useCallback(() => {
    if (capturedBitmapsRef.current.length > 0) {
      closeBitmapsSafely(capturedBitmapsRef.current);
      capturedBitmapsRef.current = [];
    }
  }, []);

  const ensureRuntime = useCallback((): ContributionAssessmentRuntime => {
    if (!runtimeRef.current) {
      runtimeRef.current = runtimeFactoryRef.current();
    }
    return runtimeRef.current;
  }, []);

  // Cleanup on unmount and pagehide so GPU ImageBitmaps and Worker never leak.
  useEffect(() => {
    const cleanup = () => {
      generationRef.current += 1;
      clearBufferedBitmaps();
      runtimeRef.current?.close();
      runtimeRef.current = null;
    };
    window.addEventListener("pagehide", cleanup);
    return () => {
      window.removeEventListener("pagehide", cleanup);
      cleanup();
    };
  }, [clearBufferedBitmaps]);

  // Stage 1 (phase === "ready"): non-blocking background init + throttled ~2.5 Hz live cue.
  useEffect(() => {
    if (phase !== "ready") {
      setLiveCue(null);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let candidateCue: LiveReadinessCue = null;
    let candidateSince = 0;

    const commitCue = (next: LiveReadinessCue) => {
      const now = performance.now();
      if (next !== candidateCue) {
        candidateCue = next;
        candidateSince = now;
        return;
      }
      if (now - candidateSince >= LIVE_CUE_DEBOUNCE_MS) {
        setLiveCue(next);
      }
    };

    const runtime = ensureRuntime();
    // Kick off non-blocking model initialization (first-time mobile users can record immediately).
    void runtime.ensureReady().then((ready) => {
      if (cancelled || !ready) return;

      const tick = async () => {
        if (cancelled) return;
        const video = videoRef.current;
        if (video && runtime.status === "ready") {
          const bitmap = await captureDownscaledBitmap(video);
          if (bitmap) {
            if (cancelled) {
              bitmap.close();
              return;
            }
            try {
              const snap = await runtime.analyzeLive(bitmap);
              if (cancelled) return;
              const nextCue: LiveReadinessCue = snap.isBlankDark
                ? "tooDark"
                : snap.shouldersVisible && snap.faceVisible
                  ? "ready"
                  : "centerFrame";
              commitCue(nextCue);
            } catch {
              // Ignore transient frame errors; runtime handles fallback state.
            }
          }
        }
        if (!cancelled && runtime.status === "ready") {
          timer = setTimeout(() => {
            void tick();
          }, liveIntervalMs);
        }
      };

      void tick();
    });

    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [ensureRuntime, liveIntervalMs, phase, videoRef]);

  // Stage 2 (phase === "recording"): PAUSE MediaPipe! Buffer ~10-12 320x240 ImageBitmaps only.
  useEffect(() => {
    if (phase !== "recording") return;

    generationRef.current += 1;
    const myGen = generationRef.current;
    clearBufferedBitmaps();
    pendingPreviewRef.current = null;
    latestOutcomeRef.current = null;
    setAssessment(null);
    setIsBlankDark(false);
    setAnalyzingPreview(false);

    let cancelled = false;
    let capturing = false;

    const sampleOnce = async () => {
      if (cancelled || capturing || capturedBitmapsRef.current.length >= MAX_RECORD_SAMPLES) {
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      capturing = true;
      try {
        const bitmap = await captureDownscaledBitmap(video);
        if (!bitmap) return;
        if (cancelled || generationRef.current !== myGen || capturedBitmapsRef.current.length >= MAX_RECORD_SAMPLES) {
          bitmap.close();
          return;
        }
        capturedBitmapsRef.current.push(bitmap);
      } finally {
        capturing = false;
      }
    };

    void sampleOnce();
    const interval = setInterval(() => {
      void sampleOnce();
    }, recordIntervalMs);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [clearBufferedBitmaps, phase, recordIntervalMs, videoRef]);

  // Stage 3A (phase === "preview"): analyze buffered ImageBitmaps asynchronously in worker (capped at 3s).
  useEffect(() => {
    if (phase !== "preview" || !recordingKey) {
      if (phase === "idle" || phase === "opening") {
        generationRef.current += 1;
        clearBufferedBitmaps();
        pendingPreviewRef.current = null;
        latestOutcomeRef.current = null;
        setAssessment(null);
        setIsBlankDark(false);
        setAnalyzingPreview(false);
      }
      return;
    }

    const myGen = ++generationRef.current;
    const bitmaps = capturedBitmapsRef.current;
    capturedBitmapsRef.current = [];
    const device = getDeviceContext();
    const runtime = ensureRuntime();

    const runPreview = async (): Promise<ClipAnalysisOutcome> => {
      if (bitmaps.length === 0) {
        return {
          assessment: buildUnavailableAssessment(
            runtime.fallbackReason ?? "unsupported",
            device,
            runtime.delegate,
          ),
          isBlankDark: false,
        };
      }

      if (runtime.status === "fallback") {
        closeBitmapsSafely(bitmaps);
        return {
          assessment: buildUnavailableAssessment(
            runtime.fallbackReason ?? "worker_error",
            device,
            "none",
          ),
          isBlankDark: false,
        };
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;

      const work = (async (): Promise<ClipAnalysisOutcome> => {
        const ready = await runtime.ensureReady();
        if (timedOut || generationRef.current !== myGen) {
          closeBitmapsSafely(bitmaps);
          return {
            assessment: buildUnavailableAssessment("preview_timeout", device, "none"),
            isBlankDark: false,
          };
        }
        if (!ready) {
          closeBitmapsSafely(bitmaps);
          return {
            assessment: buildUnavailableAssessment(
              runtime.fallbackReason ?? "worker_error",
              device,
              "none",
            ),
            isBlankDark: false,
          };
        }
        return runtime.analyzeClip(bitmaps, device);
      })();

      const timeoutPromise = new Promise<ClipAnalysisOutcome>((resolve) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          const reason = runtime.status === "loading" ? "model_loading" : "preview_timeout";
          resolve({
            assessment: buildUnavailableAssessment(reason, device, runtime.delegate),
            isBlankDark: false,
          });
        }, previewTimeoutMs);
      });

      try {
        return await Promise.race([work, timeoutPromise]);
      } catch {
        closeBitmapsSafely(bitmaps);
        return {
          assessment: buildUnavailableAssessment("worker_error", device, "none"),
          isBlankDark: false,
        };
      } finally {
        if (timeoutId !== null) clearTimeout(timeoutId);
      }
    };

    if (bitmaps.length === 0) {
      const fallbackOutcome: ClipAnalysisOutcome = {
        assessment: buildUnavailableAssessment(
          runtime.fallbackReason ?? "unsupported",
          device,
          runtime.delegate,
        ),
        isBlankDark: false,
      };
      latestOutcomeRef.current = fallbackOutcome;
      pendingPreviewRef.current = null;
      setAssessment(fallbackOutcome.assessment);
      setIsBlankDark(false);
      setAnalyzingPreview(false);
      return;
    }

    setAnalyzingPreview(true);
    const promise = runPreview().then((outcome) => {
      if (generationRef.current === myGen) {
        latestOutcomeRef.current = outcome;
        setAssessment(outcome.assessment);
        setIsBlankDark(outcome.isBlankDark);
        setAnalyzingPreview(false);
        pendingPreviewRef.current = null;
      }
      return outcome;
    });

    pendingPreviewRef.current = promise;
  }, [clearBufferedBitmaps, ensureRuntime, getDeviceContext, phase, previewTimeoutMs, recordingKey]);

  const getResolvedOutcome = useCallback((): ClipAnalysisOutcome | null => {
    if (pendingPreviewRef.current) return null;
    return latestOutcomeRef.current;
  }, []);

  const awaitAssessment = useCallback(async (): Promise<ClipAnalysisOutcome> => {
    if (pendingPreviewRef.current) {
      return pendingPreviewRef.current;
    }
    if (latestOutcomeRef.current) {
      return latestOutcomeRef.current;
    }
    return {
      assessment: buildUnavailableAssessment(
        runtimeRef.current?.fallbackReason ?? "unsupported",
        getDeviceContext(),
        runtimeRef.current?.delegate ?? "none",
      ),
      isBlankDark: false,
    };
  }, [getDeviceContext]);

  const resetSession = useCallback(() => {
    setRecordingSessionId(generateSessionId());
  }, []);

  return {
    recordingSessionId,
    liveCue,
    analyzingPreview,
    assessment,
    isBlankDark,
    getResolvedOutcome,
    awaitAssessment,
    resetSession,
  };
}
