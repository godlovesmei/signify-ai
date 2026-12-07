"use client";

import { cn } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState } from "react";
import { useMotionValue } from "motion/react";
import { ChevronRight, Sliders, Loader2, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  WebcamCapture,
  type WebcamCaptureHandle,
  type CameraState,
} from "@/components/features/translation";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import {
  classifyCameraError,
  useCameraStream,
  type CameraFacing,
} from "@/hooks/useCameraStream";
import { disposeBrowserYolo } from "@/lib/browserYoloRuntime";
import { predictFromVideoFrame, type TranslateDetection } from "@/lib/translateApi";
import {
  ALPHABET_LETTERS,
  type AlphabetLetter,
  type PracticeStats,
  applyPracticeAttempt,
  createDefaultPracticeStats,
  getPracticeStats,
  recordPracticeAttempt,
  resetPracticeStats,
} from "@/lib/userData";
import { CameraFrame } from "@/components/features/practice/CameraFrame";
import { TrailIndicator, StatusBadge } from "@/components/features/practice/AmbientStatusStrip";
import { HoldProgressRing } from "@/components/features/practice/HoldProgressRing";
import { GhostSkeleton } from "@/components/features/practice/GhostSkeleton";
import { MicroFeedback } from "@/components/features/practice/MicroFeedback";
import { SuccessOverlay } from "@/components/features/practice/SuccessOverlay";
import { TargetBlock, TargetCompact } from "@/components/features/practice/TargetBlock";
import { StatsDrawer } from "@/components/features/practice/StatsDrawer";

const PRACTICE_WS_URL = process.env.NEXT_PUBLIC_PRACTICE_WS_URL;
const MODEL_INIT_MS = 2400;
const IS_MOBILE = typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent);
const DETECTION_INTERVAL = IS_MOBILE ? 300 : 200;
const HOLD_FRAMES_NEEDED = 5;
const HOLD_CONFIDENCE_MIN = 0.78;
const HOLD_DECAY = 0.5;
const SUCCESS_PAUSE_MS = 800;
const RING_FINGER_TIP_INDEX = 16;

// ── Helpers ──────────────────────────────────────────────────────────────────

function randomLetter(): AlphabetLetter {
  return ALPHABET_LETTERS[Math.floor(Math.random() * ALPHABET_LETTERS.length)];
}

function pickAdaptiveLetter(stats: PracticeStats, exclude?: AlphabetLetter): AlphabetLetter {
  const ranked = [...ALPHABET_LETTERS].sort((a, b) => {
    const aS = stats.byLetter[a];
    const bS = stats.byLetter[b];
    if (aS.attempts === 0 && bS.attempts > 0) return -1;
    if (bS.attempts === 0 && aS.attempts > 0) return 1;
    const aAcc = aS.attempts === 0 ? 0 : aS.correct / aS.attempts;
    const bAcc = bS.attempts === 0 ? 0 : bS.correct / bS.attempts;
    if (aAcc !== bAcc) return aAcc - bAcc;
    return aS.attempts - bS.attempts;
  });
  const pool = ranked.slice(0, 6).filter((l) => l !== exclude);
  return pool[Math.floor(Math.random() * pool.length)] ?? randomLetter();
}

type LandmarkPoint = { x: number; y: number; z?: number };

type MicroFeedbackPayload = {
  x: number;
  y: number;
  text: string;
  visible: boolean;
};

function toNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function toRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function coerceLandmark(value: unknown): LandmarkPoint | null {
  if (Array.isArray(value) && value.length >= 2) {
    const x = toNumber(value[0]);
    const y = toNumber(value[1]);
    const z = toNumber(value[2]);
    if (x === null || y === null) return null;
    return { x, y, z: z ?? undefined };
  }

  const record = toRecord(value);
  if (!record) return null;
  const x = toNumber(record.x);
  const y = toNumber(record.y);
  const z = toNumber(record.z);
  if (x === null || y === null) return null;
  return { x, y, z: z ?? undefined };
}

function findLandmarks(payload: Record<string, unknown>): LandmarkPoint[] | null {
  const direct = payload.landmarks ?? payload.keypoints;
  if (Array.isArray(direct)) {
    const mapped = direct.map(coerceLandmark).filter(Boolean) as LandmarkPoint[];
    return mapped.length > 0 ? mapped : null;
  }

  const hands = payload.hands;
  if (Array.isArray(hands) && hands.length > 0) {
    const first = toRecord(hands[0]);
    if (first) {
      const list = first.landmarks ?? first.keypoints;
      if (Array.isArray(list)) {
        const mapped = list.map(coerceLandmark).filter(Boolean) as LandmarkPoint[];
        return mapped.length > 0 ? mapped : null;
      }
    }
  }

  return null;
}

function normalizeCoord(value: number | null, size?: number | null): number | null {
  if (value === null) return null;
  if (value >= 0 && value <= 1) return value * 100;
  if (size && value >= 0 && value <= size) return (value / size) * 100;
  if (value >= 0 && value <= 100) return value;
  return null;
}

function clampPercent(value: number): number {
  return Math.min(96, Math.max(4, value));
}

function getFrameSize(payload: Record<string, unknown>): { width?: number; height?: number } {
  const width = toNumber(payload.width) ?? toNumber(toRecord(payload.frame)?.width) ?? toNumber(toRecord(payload.image)?.width);
  const height = toNumber(payload.height) ?? toNumber(toRecord(payload.frame)?.height) ?? toNumber(toRecord(payload.image)?.height);
  return {
    width: width ?? undefined,
    height: height ?? undefined,
  };
}

function parsePracticeMessage(raw: unknown): MicroFeedbackPayload | null {
  const payload = toRecord(raw);
  if (!payload) return null;

  const feedback =
    toRecord(payload.feedback) ??
    toRecord(payload.micro_feedback) ??
    toRecord(payload.microFeedback) ??
    toRecord(payload.annotation);

  const fallbackPoint = toRecord(payload.point) ?? toRecord(payload.anchor);
  const feedbackPoint = toRecord(feedback?.point) ?? toRecord(feedback?.anchor);
  const text =
    (typeof feedback?.text === "string" ? feedback.text : undefined) ??
    (typeof payload.text === "string" ? payload.text : undefined) ??
    (typeof payload.message === "string" ? payload.message : undefined) ??
    "";

  const visibleRaw = feedback?.visible ?? payload.visible;
  const visible = typeof visibleRaw === "boolean" ? visibleRaw : true;

  const size = getFrameSize(payload);

  const xValue =
    toNumber(feedback?.x) ??
    toNumber(feedbackPoint?.x) ??
    toNumber(fallbackPoint?.x) ??
    toNumber(payload.x);
  const yValue =
    toNumber(feedback?.y) ??
    toNumber(feedbackPoint?.y) ??
    toNumber(fallbackPoint?.y) ??
    toNumber(payload.y);

  let xPercent = normalizeCoord(xValue, size.width);
  let yPercent = normalizeCoord(yValue, size.height);

  if (xPercent === null || yPercent === null) {
    const landmarks = findLandmarks(payload);
    if (landmarks && landmarks.length > RING_FINGER_TIP_INDEX) {
      const ringTip = landmarks[RING_FINGER_TIP_INDEX];
      xPercent = normalizeCoord(ringTip.x, size.width);
      yPercent = normalizeCoord(ringTip.y, size.height);
    }
  }

  if (xPercent === null || yPercent === null) return null;

  return {
    x: clampPercent(xPercent),
    y: clampPercent(yPercent),
    text,
    visible,
  };
}

function resolvePracticeWsUrl(): string | null {
  return PRACTICE_WS_URL?.trim() || null;
}

// ── Main component ───────────────────────────────────────────────────────────

export interface AlphabetPracticeViewProps {
  initialTarget?: AlphabetLetter | null;
}

export default function AlphabetPracticeView({
  initialTarget = null,
}: AlphabetPracticeViewProps = {}) {
  const t = useTranslations("workspace.practice");
  const commonT = useTranslations("common");

  // ── Camera state ──────────────────────────────────────────────────
  const {
    streamRef,
    selectedDeviceId,
    facingMode,
    isMirrored,
    openStream,
    stopStream: releaseCameraStream,
    nextFacingMode,
  } = useCameraStream();
  const [appState, setAppState] = useState<CameraState>("idle");
  const [apiError, setApiError] = useState(false);
  const [detections, setDetections] = useState<TranslateDetection[]>([]);
  const [currentLetter, setCurrentLetter] = useState<string | null>(null);
  const prevDeviceIdRef = useRef(selectedDeviceId);
  const [isDesktop, setIsDesktop] = useState(true);

  // ── Practice state ────────────────────────────────────────────────
  const [stats, setStats] = useState<PracticeStats>(createDefaultPracticeStats);
  const [target, setTarget] = useState<AlphabetLetter>(() => initialTarget ?? "A");
  const initialTargetAppliedRef = useRef(Boolean(initialTarget));
  const [isStatsLoading, setIsStatsLoading] = useState(true);
  const [statsLoadError, setStatsLoadError] = useState(false);
  const [holdProgress, setHoldProgress] = useState(0);
  const [isSuccessFlash, setSuccessFlash] = useState(false);
  const [trail, setTrail] = useState<AlphabetLetter[]>(() => [initialTarget ?? "A"]);
  const [ghostVisible, setGhostVisible] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // ── Micro feedback ───────────────────────────────────────────────
  const microX = useMotionValue(50);
  const microY = useMotionValue(40);
  const [microText, setMicroText] = useState("");
  const [microVisible, setMicroVisible] = useState(false);

  // ── Refs ──────────────────────────────────────────────────────────
  const webcamRef = useRef<WebcamCaptureHandle>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isBusy = useRef(false);
  const holdProgressRef = useRef(0);
  const isSucceeding = useRef(false);
  const targetRef = useRef(target);
  const startInferenceLoopRef = useRef<() => void>(() => {});
  const microPayloadRef = useRef<MicroFeedbackPayload>({
    x: 50,
    y: 40,
    text: "",
    visible: false,
  });
  const microTextRef = useRef("");
  const microVisibleRef = useRef(false);
  const microRafRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pendingTargetRef = useRef<AlphabetLetter | null>(null);
  const statsRef = useRef(stats);
  const statsRevisionRef = useRef(0);

  useEffect(() => { targetRef.current = target; }, [target]);
  useEffect(() => { statsRef.current = stats; }, [stats]);

  const loadPracticeStats = useCallback(async ({
    notify = false,
  }: { notify?: boolean } = {}) => {
    setIsStatsLoading(true);
    setStatsLoadError(false);
    const revision = statsRevisionRef.current;
    try {
      const remote = await getPracticeStats();
      if (revision !== statsRevisionRef.current) return;
      statsRef.current = remote;
      setStats(remote);
      if (initialTargetAppliedRef.current) {
        initialTargetAppliedRef.current = false;
      } else {
        setTarget((current) => pickAdaptiveLetter(remote, current));
      }
    } catch {
      setStatsLoadError(true);
      if (notify) {
        toast.error(t("loadError"), {
          id: "practice-progress-load-error",
        });
      }
    } finally {
      setIsStatsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadPracticeStats();
  }, [loadPracticeStats]);

  const recordAttemptOptimistically = useCallback(
    (letter: AlphabetLetter, correct: boolean) => {
      const attempt = {
        id: crypto.randomUUID(),
        letter,
        correct,
        attemptedAt: new Date().toISOString(),
      };
      const revision = ++statsRevisionRef.current;
      const optimistic = applyPracticeAttempt(statsRef.current, attempt);
      statsRef.current = optimistic;
      setStats(optimistic);

      void recordPracticeAttempt(attempt)
        .then((remote) => {
          if (revision !== statsRevisionRef.current) return;
          statsRef.current = remote;
          setStats(remote);
        })
        .catch(async () => {
          toast.error(t("syncError"), {
            id: "practice-attempt-sync-error",
          });
          if (revision !== statsRevisionRef.current) return;
          try {
            const remote = await getPracticeStats();
            if (revision !== statsRevisionRef.current) return;
            statsRef.current = remote;
            setStats(remote);
          } catch {
            // Keep the optimistic state until the next successful refresh.
          }
        });

      return optimistic;
    },
    [t],
  );

  const isMirroredRef = useRef(isMirrored);
  useEffect(() => {
    isMirroredRef.current = isMirrored;
  }, [isMirrored]);

  const scheduleMicroUpdate = useCallback(() => {
    if (microRafRef.current !== null) return;
    microRafRef.current = requestAnimationFrame(() => {
      microRafRef.current = null;
      const { x, y, text, visible } = microPayloadRef.current;

      const finalX = isMirroredRef.current ? 100 - x : x;
      microX.set(finalX);
      microY.set(y);
      if (text !== microTextRef.current) {
        microTextRef.current = text;
        setMicroText(text);
      }
      if (visible !== microVisibleRef.current) {
        microVisibleRef.current = visible;
        setMicroVisible(visible);
      }
    });
  }, [microX, microY]);

  const applyMicroFeedback = useCallback((payload: MicroFeedbackPayload) => {
    microPayloadRef.current = payload;
    scheduleMicroUpdate();
  }, [scheduleMicroUpdate]);

  const clearMicroFeedback = useCallback(() => {
    microPayloadRef.current = {
      ...microPayloadRef.current,
      text: "",
      visible: false,
    };
    scheduleMicroUpdate();
  }, [scheduleMicroUpdate]);

  useEffect(() => {
    return () => {
      if (microRafRef.current !== null) {
        cancelAnimationFrame(microRafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setTrail((prev) => {
      const last = prev[prev.length - 1];
      if (last === target) return prev.length > 0 ? prev : [target];
      return [...prev, target].slice(-3);
    });
    clearMicroFeedback();
  }, [target, clearMicroFeedback]);

  useEffect(() => {
    captureCanvasRef.current = document.createElement("canvas");
    return () => { captureCanvasRef.current = null; };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mediaQuery = window.matchMedia("(min-width: 768px)");
    const handleChange = () => setIsDesktop(mediaQuery.matches);
    handleChange();
    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, []);

  useEffect(() => {
    const stream = streamRef.current;
    const video = webcamRef.current?.videoElement;
    if (!stream || !video) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.play().catch(() => {});
  }, [isDesktop, streamRef]);

  useEffect(() => {
    return () => {
      stopStream();
      if (timerRef.current) clearInterval(timerRef.current);
      disposeBrowserYolo();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const wasDetectingRef = useRef(false);
  useEffect(() => {
    function onVisibility() {
      if (document.hidden && appState === "detecting") {
        wasDetectingRef.current = true;
        if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
      } else if (!document.hidden && wasDetectingRef.current) {
        wasDetectingRef.current = false;
        startInferenceLoopRef.current();
      }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [appState]);

  useEffect(() => {
    const wsUrl = resolvePracticeWsUrl();
    if (!wsUrl || appState !== "detecting") return;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.addEventListener("open", () => {
      const letter = pendingTargetRef.current ?? targetRef.current;
      pendingTargetRef.current = null;
      ws.send(JSON.stringify({ type: "practice_target", target: letter }));
    });

    ws.addEventListener("message", (event) => {
      let decoded: string | null = null;
      if (typeof event.data === "string") {
        decoded = event.data;
      } else if (event.data instanceof ArrayBuffer) {
        decoded = new TextDecoder().decode(event.data);
      }
      if (!decoded) return;
      try {
        const parsed = JSON.parse(decoded);
        const payload = parsePracticeMessage(parsed);
        if (payload) applyMicroFeedback(payload);
      } catch {
        // Ignore malformed payloads.
      }
    });

    ws.addEventListener("close", () => {
      wsRef.current = null;
    });

    ws.addEventListener("error", () => {
      wsRef.current = null;
    });

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [appState, applyMicroFeedback]);

  useEffect(() => {
    if (appState !== "detecting") return;
    const payload = JSON.stringify({ type: "practice_target", target });
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(payload);
    } else {
      pendingTargetRef.current = target;
    }
  }, [appState, target]);

  // ── Camera helpers ────────────────────────────────────────────────

  const stopStream = useCallback(() => {
    releaseCameraStream(webcamRef.current?.videoElement);
  }, [releaseCameraStream]);

  // ── Success handler ───────────────────────────────────────────────

  const triggerSuccess = useCallback((letter: AlphabetLetter) => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    clearMicroFeedback();
    setSuccessFlash(true);

    const newStats = recordAttemptOptimistically(letter, true);

    setTimeout(() => {
      const next = pickAdaptiveLetter(newStats, letter);
      setTarget(next);
      targetRef.current = next;
      holdProgressRef.current = 0;
      setHoldProgress(0);
      setCurrentLetter(null);
      setDetections([]);
      setSuccessFlash(false);
      isSucceeding.current = false;
      startInferenceLoopRef.current();
    }, SUCCESS_PAUSE_MS);
  }, [clearMicroFeedback, recordAttemptOptimistically]);

  // ── Inference loop ────────────────────────────────────────────────

  const startInferenceLoop = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }

    timerRef.current = setInterval(async () => {
      if (isBusy.current || isSucceeding.current) return;
      const video = webcamRef.current?.videoElement;
      const canvas = captureCanvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      isBusy.current = true;
      try {
        const result = await predictFromVideoFrame(video, canvas);
        if (result === null) {
          setApiError(true);
          setDetections([]);
          return;
        }

        setApiError(false);

        const dets = result.detections ?? [];
        setDetections(dets);

        if (dets.length === 0) {
          setCurrentLetter(null);
          holdProgressRef.current = Math.max(0, holdProgressRef.current - HOLD_DECAY);
          setHoldProgress(holdProgressRef.current);
          return;
        }

        const top = dets.reduce((best, cur) =>
          cur.confidence > best.confidence ? cur : best,
        );
        setCurrentLetter(top.class);

        if (top.class === targetRef.current && top.confidence >= HOLD_CONFIDENCE_MIN) {
          holdProgressRef.current = Math.min(HOLD_FRAMES_NEEDED, holdProgressRef.current + 1);
        } else {
          holdProgressRef.current = Math.max(0, holdProgressRef.current - HOLD_DECAY);
        }
        setHoldProgress(holdProgressRef.current);

        if (holdProgressRef.current >= HOLD_FRAMES_NEEDED && !isSucceeding.current) {
          isSucceeding.current = true;
          triggerSuccess(targetRef.current);
        }
      } finally {
        isBusy.current = false;
      }
    }, DETECTION_INTERVAL);
  }, [triggerSuccess]);

  useEffect(() => {
    startInferenceLoopRef.current = startInferenceLoop;
  }, [startInferenceLoop]);

  // ── Skip ──────────────────────────────────────────────────────────

  const handleSkip = useCallback(() => {
    if (isSucceeding.current) return;
    clearMicroFeedback();
    const newStats = recordAttemptOptimistically(target, false);
    holdProgressRef.current = 0;
    setHoldProgress(0);
    setCurrentLetter(null);
    setDetections([]);
    const next = pickAdaptiveLetter(newStats, target);
    setTarget(next);
    targetRef.current = next;
  }, [clearMicroFeedback, recordAttemptOptimistically, target]);

  // ── Camera lifecycle ──────────────────────────────────────────────

  const startDetection = useCallback(() => {
    setAppState("detecting");
    startInferenceLoop();
  }, [startInferenceLoop]);

  const startCamera = useCallback(
    async (options: { facingMode?: CameraFacing; deviceId?: string } = {}) => {
      setAppState("requesting");
      setApiError(false);
      stopStream();
      isSucceeding.current = false;
      holdProgressRef.current = 0;
      setHoldProgress(0);

      try {
        const stream = await openStream({
          facingMode: options.facingMode ?? facingMode,
          deviceId: options.deviceId,
        });
        const video = webcamRef.current?.videoElement;
        if (video) {
          video.srcObject = stream;
          await video.play();
        }
        setAppState("loading");
        setTimeout(() => {
          startDetection();
        }, MODEL_INIT_MS);
      } catch (err: unknown) {
        setAppState(classifyCameraError(err));
      }
    },
    [facingMode, openStream, stopStream, startDetection],
  );

  const stopDetection = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    isBusy.current = false;
    holdProgressRef.current = 0;
    isSucceeding.current = false;
    clearMicroFeedback();
    setDetections([]);
    setCurrentLetter(null);
    setHoldProgress(0);
    if (appState === "detecting") setAppState("ready");
  }, [appState, clearMicroFeedback]);

  useEffect(() => {
    if (prevDeviceIdRef.current === selectedDeviceId) return;
    prevDeviceIdRef.current = selectedDeviceId;
    if ((appState === "ready" || appState === "detecting") && selectedDeviceId) {
      stopDetection();
      void startCamera({ deviceId: selectedDeviceId });
    }
  }, [appState, selectedDeviceId, startCamera, stopDetection]);

  const handleReset = useCallback(() => {
    stopStream();
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    isBusy.current = false;
    holdProgressRef.current = 0;
    isSucceeding.current = false;
    clearMicroFeedback();
    setAppState("idle");
    setDetections([]);
    setCurrentLetter(null);
    setHoldProgress(0);
    setApiError(false);
    setSuccessFlash(false);
  }, [clearMicroFeedback, stopStream]);

  const flipCamera = useCallback(() => {
    const next = nextFacingMode();
    stopDetection();
    void startCamera({ facingMode: next, deviceId: "" });
  }, [nextFacingMode, stopDetection, startCamera]);

  const handleResetProgress = useCallback(() => {
    const revision = ++statsRevisionRef.current;
    const next = createDefaultPracticeStats();
    statsRef.current = next;
    setStats(next);
    setTarget(randomLetter());
    holdProgressRef.current = 0;
    setHoldProgress(0);
    clearMicroFeedback();
    void resetPracticeStats()
      .then((remote) => {
        if (revision !== statsRevisionRef.current) return;
        statsRef.current = remote;
        setStats(remote);
        toast.success(t("resetSuccess"));
      })
      .catch(async () => {
        toast.error(t("resetError"));
        if (revision !== statsRevisionRef.current) return;
        try {
          const remote = await getPracticeStats();
          if (revision !== statsRevisionRef.current) return;
          statsRef.current = remote;
          setStats(remote);
        } catch {
          // Keep the empty optimistic state until the next refresh.
        }
      });
  }, [clearMicroFeedback, t]);

  useEffect(() => {
    if (appState !== "detecting") {
      clearMicroFeedback();
    }
  }, [appState, clearMicroFeedback]);

  // ── Derived values ────────────────────────────────────────────────

  const isActive = appState === "detecting";
  const statusTone =
    appState === "requesting" || appState === "loading"
      ? "processing"
      : appState === "detecting"
        ? detections.length > 0
          ? "hand"
          : "no-hand"
        : "no-hand";

  const breadcrumb = trail.length > 0 ? trail : [target];
  const weakLetters = Object.entries(stats.byLetter)
    .filter(([, s]) => s.attempts > 0 && s.correct / s.attempts < 0.7)
    .map(([l]) => l as AlphabetLetter)
    .slice(0, 5);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-cohere-canvas text-cohere-ink">
      <div className="min-h-0 flex-1">
        <div
          className="grid min-h-full gap-4 p-3 md:gap-5 md:p-6 lg:grid-cols-[280px_minmax(0,1fr)_320px] lg:p-8"
          style={{
            paddingBottom: "calc(1.5rem + var(--workspace-mobile-nav-offset, 0px))",
          }}
        >
          <div className="flex min-w-0 flex-col gap-4 md:gap-5">
            <section className="rounded-sm border border-cohere-hairline bg-cohere-stone p-4 md:p-5">
              <p className="mb-3 text-mono-label text-[12px] text-cohere-slate md:mb-5">{t("target")}</p>
              <div className="hidden lg:block">
                <TargetBlock letter={target} />
              </div>
              <div className="lg:hidden">
                <TargetCompact letter={target} />
              </div>
            </section>

            <section className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-4 md:p-5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-mono-label text-[12px] text-cohere-slate">{t("performance")}</p>
                {isStatsLoading ? (
                  <span role="status" aria-label={t("loading")}>
                    <Loader2 className="size-4 animate-spin text-cohere-slate" aria-hidden="true" />
                  </span>
                ) : statsLoadError ? (
                  <button
                    type="button"
                    onClick={() => void loadPracticeStats({ notify: true })}
                    className="inline-flex size-9 items-center justify-center rounded-sm text-cohere-error transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                    aria-label={t("retry")}
                  >
                    <RefreshCw className="size-4" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
              <div className="mt-4 grid grid-cols-3 gap-3 md:mt-5 lg:grid-cols-1">
                {[
                  [t("samples"), stats.totalAttempts],
                  [t("precision"), `${stats.totalAttempts === 0 ? 0 : Math.round((stats.correctAttempts / stats.totalAttempts) * 100)}%`],
                  [t("streak"), stats.currentStreak],
                ].map(([label, value]) => (
                  <div key={label} className="border-t border-cohere-hairline pt-3">
                    <p className="text-[12px] text-cohere-slate">{label}</p>
                    <p className="mt-1 text-[28px] leading-none text-cohere-ink tabular-nums">{value}</p>
                  </div>
                ))}
              </div>

              {weakLetters.length > 0 && (
                <div className="mt-6 border-t border-cohere-hairline pt-5">
                  <p className="mb-3 text-mono-label text-[11px] text-cohere-slate">{t("focusQueue")}</p>
                  <div className="flex flex-wrap gap-2">
                    {weakLetters.map((letter) => (
                      <span
                        key={letter}
                        className={cn(
                          "rounded-[30px] border px-3 py-1 text-[12px]",
                          letter === target
                            ? "border-cohere-green bg-cohere-pale-green text-cohere-green dark:border-emerald-400/40 dark:bg-emerald-950/70 dark:text-emerald-300"
                            : "border-cohere-hairline bg-cohere-canvas text-cohere-slate"
                        )}
                      >
                        {letter}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>

          <section className="flex min-h-[460px] min-w-0 flex-col gap-3 md:min-h-[560px] md:gap-4 lg:min-h-0">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <StatusBadge status={statusTone} />
              <TrailIndicator trail={breadcrumb} />
            </div>

            <div className="relative min-h-[380px] flex-1 md:min-h-[420px] xl:h-[clamp(520px,70vh,780px)] xl:max-h-[780px]">
              <CameraFrame
                isActive={isActive}
                isDetecting={isActive && detections.length > 0}
                isMatching={isActive && currentLetter === target}
                isSuccess={isSuccessFlash}
                className="h-full w-full"
              >
                <WebcamCapture
                  ref={webcamRef}
                  state={appState}
                  isMirrored={isMirrored}
                  detections={detections}
                  apiError={apiError}
                  hasMultipleCameras={true}
                  onRequestCamera={() => startCamera()}
                  onStartDetection={startDetection}
                  onStopDetection={stopDetection}
                  onFlipCamera={flipCamera}
                  onReset={handleReset}
                />

                {isActive && <GhostSkeleton letter={target} visible={ghostVisible} />}

                {isActive && (
                  <MicroFeedback
                    x={microX}
                    y={microY}
                    text={microText}
                    visible={microVisible}
                  />
                )}

                <SuccessOverlay show={isSuccessFlash} letter={target} />
              </CameraFrame>
            </div>
          </section>

          <div className="flex min-w-0 flex-col gap-4 md:gap-5">
            <section className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-5">
              <p className="text-mono-label text-[12px] text-cohere-slate">{t("holdProgress")}</p>
              <div className="mt-6 flex flex-col items-center gap-6">
                <HoldProgressRing progress={holdProgress} total={HOLD_FRAMES_NEEDED} size="xl" />
                <div className="w-full">
                  <div className="h-1 w-full overflow-hidden bg-cohere-hairline">
                    <div
                      className="h-full w-full origin-left bg-cohere-green transition-transform duration-300 dark:bg-emerald-400"
                      style={{ transform: `scaleX(${Math.min(1, holdProgress / HOLD_FRAMES_NEEDED)})` }}
                    />
                  </div>
                  <p className="mt-3 text-center text-[12px] text-cohere-slate">{t("maintainGesture")}</p>
                </div>
              </div>
            </section>

            <section className="rounded-sm border border-cohere-hairline bg-cohere-stone p-5">
              <p className="mb-5 text-mono-label text-[12px] text-cohere-slate">{t("controls")}</p>
              <div className="flex flex-col gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSkip}
                  disabled={!isActive || isSuccessFlash}
                  className="min-h-11 justify-between sm:min-h-10"
                >
                  {t("skipTarget")} <ChevronRight className="size-4" aria-hidden="true" />
                </Button>

                <Dialog
                  open={configOpen}
                  onOpenChange={(nextOpen) => {
                    setConfigOpen(nextOpen);
                    if (!nextOpen) setConfirmReset(false);
                  }}
                >
                  <DialogTrigger asChild>
                    <Button type="button" variant="outline" className="min-h-11 justify-between sm:min-h-10">
                      {t("sessionConfigShort")} <Sliders className="size-4" aria-hidden="true" />
                    </Button>
                  </DialogTrigger>
                  <DialogContent className="max-w-[420px] rounded-lg border-cohere-hairline bg-cohere-canvas p-6 text-cohere-ink">
                    <DialogHeader>
                      <DialogTitle className="text-[24px] leading-[1.3]">{t("sessionConfig")}</DialogTitle>
                      <DialogDescription className="sr-only">
                        {t("sessionConfigDescription")}
                      </DialogDescription>
                    </DialogHeader>
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-4 border-t border-cohere-hairline pt-4">
                        <label htmlFor="practice-guide-overlay" className="text-[14px] text-cohere-ink">
                          {t("guideOverlay")}
                        </label>
                        <Switch
                          id="practice-guide-overlay"
                          checked={ghostVisible}
                          onCheckedChange={setGhostVisible}
                          aria-label={t("guideOverlay")}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-4 border-t border-cohere-hairline pt-4">
                        <label htmlFor="practice-insight-metrics" className="text-[14px] text-cohere-ink">
                          {t("insightMetrics")}
                        </label>
                        <Switch
                          id="practice-insight-metrics"
                          checked={statsOpen}
                          onCheckedChange={setStatsOpen}
                          aria-label={t("insightMetrics")}
                        />
                      </div>
                      {confirmReset ? (
                        <div className="space-y-3 rounded-md border border-cohere-error/40 bg-cohere-stone p-4">
                          <p className="text-sm font-medium text-cohere-ink">
                            {t("resetConfirmTitle")}
                          </p>
                          <p className="text-xs leading-relaxed text-cohere-body-muted">
                            {t("resetConfirmBody")}
                          </p>
                          <div className="flex flex-wrap gap-2 pt-1">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-10 flex-1"
                              onClick={() => setConfirmReset(false)}
                            >
                              {commonT("cancel")}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="min-h-10 flex-1 border-cohere-error/50 text-cohere-error hover:bg-cohere-error/10 hover:text-cohere-error"
                              onClick={() => {
                                handleResetProgress();
                                setConfirmReset(false);
                                setConfigOpen(false);
                              }}
                            >
                              {t("confirmReset")}
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 w-full text-cohere-error hover:text-cohere-error"
                          onClick={() => setConfirmReset(true)}
                        >
                          {t("resetProgress")}
                        </Button>
                      )}
                    </div>
                  </DialogContent>
                </Dialog>

                <Button type="button" variant="outline" className="min-h-11 justify-between sm:min-h-10" onClick={handleReset}>
                  {t("resetCamera")}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setGhostVisible(!ghostVisible)}
                  aria-pressed={ghostVisible}
                  className="min-h-11 justify-between sm:min-h-10"
                >
                  {ghostVisible ? t("hideGuide") : t("showGuide")}
                </Button>
              </div>
            </section>

            <StatsDrawer
              open={statsOpen}
              stats={stats}
              weakLetters={weakLetters}
              target={target}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
