"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FlaskConical,
  Play,
  RotateCcw,
  Square,
  Timer,
  Trash2,
  Video,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

import WordCameraConsole, {
  type LiveLandmarksOverlay,
  type WordCameraConsoleHandle,
  type WordCameraPhase,
  type WordLiveCaption,
} from "@/components/features/words/WordCameraConsole";
import WordReferenceVideo from "@/components/features/words/WordReferenceVideo";
import { Button } from "@/components/ui/Button";
import {
  classifyCameraError,
  useCameraStream,
  type CameraFacing,
} from "@/hooks/useCameraStream";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { parseDelegatePreference } from "@/lib/words/extractorConfig";
import { formatXy49Landmarks, formatXy49Mask } from "@/lib/words/landmarkMapping";
import { DEFAULT_WORD_MODEL_VERSION } from "@/lib/words/wordCatalog";
import type {
  WordConfigResponse,
  WordPredictRequest,
  WordPredictionResponse,
} from "@/lib/words/wordApi";
import {
  createWordExtractorRuntime,
  type WordExtractorRuntime,
} from "@/lib/words/wordExtractorRuntime";
import {
  loadWordBrowserManifest,
  manifestToWordConfig,
  preloadWordOnnxSession,
  runBrowserWordPrediction,
} from "@/lib/words/wordOnnxSession";
import {
  WordStreamController,
  type WordAttemptTiming,
  type WordStreamSnapshot,
} from "@/lib/words/wordStreamController";
import {
  EVAL_PROTOCOLS,
  buildEvalSteps,
  evaluateSingleTrial,
  evaluateStreamSequence,
  sanitizeMetadataText,
  serializeEvalCsv,
  serializeEvalMarkdown,
  summarizeEvalSession,
  type BackgroundCondition,
  type DistanceCondition,
  type EvalProtocolId,
  type EvalSessionMetadata,
  type EvalTrialRecord,
  type ExportedLiveEvalSession,
  type LightingCondition,
  type UnseenPreset,
  type WilsonInterval,
} from "@/lib/words/wordEvalProtocols";

const INITIAL_SNAPSHOT: WordStreamSnapshot = {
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

function formatInterval(ci: WilsonInterval): string {
  if (ci.rate === null || ci.ciLow === null || ci.ciHigh === null) {
    return "0/0 (belum ada data)";
  }
  return `${ci.numerator}/${ci.denominator} · ${(ci.rate * 100).toFixed(1)}% (CI 95%: ${(ci.ciLow * 100).toFixed(0)}–${(ci.ciHigh * 100).toFixed(0)}%)`;
}

function detectDefaultDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Desktop-Browser";
  const ua = navigator.userAgent;
  const isMobile = /Android|iPhone|iPad|Mobile/i.test(ua);
  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Firefox\//i.test(ua)
      ? "Firefox"
      : /Chrome\//i.test(ua)
        ? "Chrome"
        : /Safari\//i.test(ua)
          ? "Safari"
          : "Browser";
  return `${isMobile ? "Mobile" : "Desktop"}-${browser}`;
}

export default function WordEvalLabContent() {
  const {
    streamRef,
    selectedDeviceId,
    hasMultipleCameras,
    facingMode,
    isMirrored,
    toggleMirrored,
    openStream,
    stopStream,
    nextFacingMode,
  } = useCameraStream();

  const [config, setConfig] = useState<WordConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState(false);

  const [protocol, setProtocol] = useState<EvalProtocolId>("unseen-signer");
  const [metadata, setMetadata] = useState<EvalSessionMetadata>(() => ({
    signerCode: "P01",
    lighting: "bright",
    background: "plain",
    distance: "normal",
    deviceLabel: detectDefaultDeviceLabel(),
    unseenPreset: "pilot10",
    includeLandmarks: false,
  }));

  const [stepIndex, setStepIndex] = useState(0);
  const [showRefVideo, setShowRefVideo] = useState(true);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [captureArmed, setCaptureArmed] = useState(true);
  const [trialsByProtocol, setTrialsByProtocol] = useState<
    Record<EvalProtocolId, EvalTrialRecord[]>
  >({
    "unseen-signer": [],
    "u01-ood": [],
    "u02-incomplete": [],
    "u03-occlusion": [],
    "live-stream": [],
  });

  // Live stream protocol state (5 words continuous capture)
  const [streamRecording, setStreamRecording] = useState(false);
  const [streamObserved, setStreamObserved] = useState<string[]>([]);
  const [streamTimings, setStreamTimings] = useState<WordAttemptTiming[]>([]);

  // Fixed window capture state (for U-03 empty camera / occlusion / slow OOD)
  const [windowCapturing, setWindowCapturing] = useState(false);
  const [windowRemainingMs, setWindowRemainingMs] = useState(0);

  const [cameraPhase, setCameraPhase] = useState<WordCameraPhase>("idle");
  const [streamSnapshot, setStreamSnapshot] = useState<WordStreamSnapshot>(INITIAL_SNAPSHOT);
  const [liveLandmarks, setLiveLandmarks] = useState<LiveLandmarksOverlay | null>(null);
  const [liveCaption, setLiveCaption] = useState<WordLiveCaption | null>(null);

  const cameraRef = useRef<WordCameraConsoleHandle>(null);
  const extractorRef = useRef<WordExtractorRuntime | null>(null);
  const controllerRef = useRef<WordStreamController | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const lastPayloadRef = useRef<WordPredictRequest | null>(null);
  const windowTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const steps = useMemo(
    () => buildEvalSteps(protocol, metadata.unseenPreset),
    [protocol, metadata.unseenPreset],
  );
  const safeStepIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const currentStep = steps[safeStepIndex];
  const currentProtocolDef =
    EVAL_PROTOCOLS.find((item) => item.id === protocol) ?? EVAL_PROTOCOLS[0];
  const currentTrials = trialsByProtocol[protocol];
  const sessionSummary = useMemo(
    () => summarizeEvalSession(protocol, currentTrials),
    [protocol, currentTrials],
  );

  // Refs for fresh state inside WordStreamController callbacks
  const protocolRef = useRef(protocol);
  const currentStepRef = useRef(currentStep);
  const captureArmedRef = useRef(captureArmed);
  const autoAdvanceRef = useRef(autoAdvance);
  const includeLandmarksRef = useRef(metadata.includeLandmarks);
  const streamRecordingRef = useRef(streamRecording);
  const windowCapturingRef = useRef(windowCapturing);
  const stepsLengthRef = useRef(steps.length);

  useEffect(() => {
    protocolRef.current = protocol;
    currentStepRef.current = currentStep;
    captureArmedRef.current = captureArmed;
    autoAdvanceRef.current = autoAdvance;
    includeLandmarksRef.current = metadata.includeLandmarks;
    streamRecordingRef.current = streamRecording;
    windowCapturingRef.current = windowCapturing;
    stepsLengthRef.current = steps.length;
  }, [
    protocol,
    currentStep,
    captureArmed,
    autoAdvance,
    metadata.includeLandmarks,
    streamRecording,
    windowCapturing,
    steps.length,
  ]);

  const loadManifestConfig = useCallback(async (signal?: AbortSignal) => {
    setConfigLoading(true);
    setConfigError(false);
    try {
      const manifest = await loadWordBrowserManifest(signal);
      if (signal?.aborted) return;
      setConfig(manifestToWordConfig(manifest));
    } catch {
      if (signal?.aborted) return;
      setConfig(null);
      setConfigError(true);
    } finally {
      if (!signal?.aborted) setConfigLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const ac = new AbortController();
    void loadManifestConfig(ac.signal);
    return () => {
      mountedRef.current = false;
      ac.abort();
      if (windowTimerRef.current) clearInterval(windowTimerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      controllerRef.current?.resetSession();
      extractorRef.current?.close();
      stopStream();
    };
  }, [loadManifestConfig, stopStream]);

  const stopSessionResources = useCallback(() => {
    if (windowTimerRef.current) {
      clearInterval(windowTimerRef.current);
      windowTimerRef.current = null;
    }
    setWindowCapturing(false);
    setWindowRemainingMs(0);
    setStreamRecording(false);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    controllerRef.current?.resetSession();
    controllerRef.current = null;
    extractorRef.current?.close();
    extractorRef.current = null;
    stopStream(cameraRef.current?.videoElement);
    setLiveLandmarks(null);
  }, [stopStream]);

  const appendTrial = useCallback(
    (targetProtocol: EvalProtocolId, trial: EvalTrialRecord) => {
      setTrialsByProtocol((prev) => ({
        ...prev,
        [targetProtocol]: [trial, ...prev[targetProtocol]],
      }));
    },
    [],
  );

  const handleEvalPrediction = useCallback(
    (prediction: WordPredictionResponse, timing?: WordAttemptTiming) => {
      if (!mountedRef.current || windowCapturingRef.current) return;

      const activeProto = protocolRef.current;
      const step = currentStepRef.current;
      if (!step) return;

      // Live stream mode collects all RECOGNIZED words while streamRecording is active.
      if (activeProto === "live-stream") {
        if (!streamRecordingRef.current) return;
        if (prediction.decision === "RECOGNIZED" && prediction.label) {
          setStreamObserved((prev) => [...prev, prediction.label!]);
          if (timing) setStreamTimings((prev) => [...prev, timing]);
          setLiveCaption({
            id: prediction.event_id,
            kind: "recognized",
            word: prediction.label,
          });
        } else if (prediction.decision === "UNRECOGNIZED") {
          setLiveCaption({ id: prediction.event_id, kind: "unrecognized" });
        } else {
          setLiveCaption({ id: prediction.event_id, kind: "invalid" });
        }
        return;
      }

      if (!captureArmedRef.current) return;

      const outcome = evaluateSingleTrial(step, prediction.decision, prediction.label);
      const rawPayload = includeLandmarksRef.current ? lastPayloadRef.current : null;
      const trial: EvalTrialRecord = {
        trialId: crypto.randomUUID(),
        stepId: step.id,
        stepTitle: step.title,
        category: step.category,
        expectedOutcome: step.expectedOutcome,
        expectedLabel: step.expectedLabel ?? null,
        decision: prediction.decision,
        predictedLabel: prediction.label ?? null,
        reason: prediction.reason ?? null,
        confidence: typeof prediction.confidence === "number" ? prediction.confidence : null,
        margin: typeof prediction.margin === "number" ? prediction.margin : null,
        energy: typeof prediction.energy === "number" ? prediction.energy : null,
        topK: prediction.top_k ?? [],
        e2eMs: timing?.e2eMs ?? null,
        endpointWaitMs: timing?.endpointWaitMs ?? null,
        inferenceMs: prediction.inference_ms ?? null,
        processingMs: prediction.processing_ms ?? null,
        frameCount: timing?.frameCount ?? 0,
        passed: outcome.passed,
        statusNote: outcome.statusNote,
        recordedAt: new Date().toISOString(),
        ...(rawPayload
          ? {
              rawSequence: {
                width: rawPayload.width,
                height: rawPayload.height,
                timestamps_ms: rawPayload.timestamps_ms,
                landmarks: rawPayload.landmarks,
                mask: rawPayload.mask,
              },
            }
          : {}),
      };

      appendTrial(activeProto, trial);
      setLiveCaption({
        id: prediction.event_id,
        kind:
          prediction.decision === "RECOGNIZED"
            ? "recognized"
            : prediction.decision === "UNRECOGNIZED"
              ? "unrecognized"
              : "invalid",
        word: prediction.label ?? undefined,
        matchedTarget: outcome.passed,
      });

      if (autoAdvanceRef.current) {
        setStepIndex((prev) => Math.min(prev + 1, Math.max(0, stepsLengthRef.current - 1)));
      }
    },
    [appendTrial],
  );

  const startLoop = useCallback(() => {
    const tick = (now: number) => {
      if (!mountedRef.current) return;
      const video = cameraRef.current?.videoElement;
      const controller = controllerRef.current;
      if (
        video &&
        controller &&
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        void controller.processFrame(video, now, video.videoWidth, video.videoHeight).catch(() => {
          // Transient extraction frame error ignored safely.
        });
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const startCameraSession = useCallback(
    async (options: { facingMode?: CameraFacing; deviceId?: string } = {}) => {
      if (!config?.ready) return;
      stopSessionResources();
      setCameraPhase("requesting");
      setStreamSnapshot(INITIAL_SNAPSHOT);

      let stream: MediaStream;
      try {
        stream = await openStream({
          facingMode: options.facingMode ?? facingMode,
          deviceId: options.deviceId,
        });
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setCameraPhase(classifyCameraError(error));
        return;
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const video = cameraRef.current?.videoElement;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }

      setCameraPhase("loading-extractor");
      const initStarted = performance.now();
      const requestedDelegate =
        typeof window !== "undefined"
          ? parseDelegatePreference(new URLSearchParams(window.location.search).get("delegate"))
          : "auto";
      try {
        const [extractor] = await Promise.all([
          createWordExtractorRuntime({ delegate: requestedDelegate }),
          preloadWordOnnxSession().catch(() => null),
        ]);
        const coldStartMs = Math.max(0, performance.now() - initStarted);
        if (!mountedRef.current || streamRef.current !== stream) {
          extractor.close();
          return;
        }
        extractorRef.current = extractor;

        const observedExtractor = {
          detectFrame: async (source: Parameters<typeof extractor.detectFrame>[0], ts: number) => {
            const res = await extractor.detectFrame(source, ts);
            if (mountedRef.current) {
              setLiveLandmarks({ landmarks: res.landmarks, mask: res.mask });
            }
            return res;
          },
        };

        // Eval lab runs local ONNX inference directly without polluting user history in Supabase.
        const localEvalPredict = async (
          payload: WordPredictRequest,
          opts?: { signal?: AbortSignal },
        ): Promise<WordPredictionResponse> => {
          lastPayloadRef.current = payload;
          const local = await runBrowserWordPrediction(payload, opts?.signal);
          return {
            event_id: crypto.randomUUID(),
            attempt_id: local.attempt_id,
            replayed: false,
            persisted: false,
            model_version: local.model_version,
            feature_version: local.feature_version,
            policy_status: local.policy_status,
            release_stage: local.release_stage,
            decision: local.decision,
            label: local.label,
            class_index: local.class_index,
            confidence: local.confidence,
            margin: local.margin,
            energy: local.energy,
            reason: local.reason,
            top_k: local.top_k,
            quality: local.quality,
            inference_ms: local.inference_ms,
            processing_ms: local.processing_ms,
            created_at: new Date().toISOString(),
          };
        };

        const controller = new WordStreamController({
          config,
          extractor: observedExtractor,
          predictFn: localEvalPredict,
          coldStartMs,
          onStateChange: (snap) => {
            if (mountedRef.current) setStreamSnapshot(snap);
          },
          onPrediction: handleEvalPrediction,
        });
        controllerRef.current = controller;
        setStreamSnapshot(controller.getSnapshot());
        setCameraPhase("active");
        startLoop();
      } catch {
        if (!mountedRef.current) return;
        stopSessionResources();
        setCameraPhase("error-device");
      }
    },
    [config, facingMode, handleEvalPrediction, openStream, startLoop, stopSessionResources, streamRef],
  );

  const stopCameraSession = useCallback(() => {
    stopSessionResources();
    setCameraPhase("idle");
    setStreamSnapshot(INITIAL_SNAPSHOT);
  }, [stopSessionResources]);

  const handleFlipCamera = useCallback(() => {
    const nextFacing = nextFacingMode();
    if (cameraPhase === "active") {
      void startCameraSession({ facingMode: nextFacing, deviceId: "" });
    }
  }, [cameraPhase, nextFacingMode, startCameraSession]);

  /**
   * Fixed-duration capture window (e.g. 3s) for U-03 empty camera / occlusion / non-triggering OOD,
   * pulling frames directly from the controller ring buffer and running the real temporal-v2 ONNX pipeline.
   */
  const runFixedWindowCapture = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller || !config?.ready || !currentStep || windowCapturing) return;

    const durationMs = currentStep.windowDurationMs ?? 3000;
    const captureStartedAt = performance.now();
    const startBufferLen = controller.getSnapshot().metrics.sampledFrames;
    setWindowCapturing(true);
    setWindowRemainingMs(durationMs);

    windowTimerRef.current = setInterval(() => {
      const elapsed = performance.now() - captureStartedAt;
      const remaining = Math.max(0, durationMs - elapsed);
      setWindowRemainingMs(remaining);

      if (remaining <= 0) {
        if (windowTimerRef.current) {
          clearInterval(windowTimerRef.current);
          windowTimerRef.current = null;
        }
        const frames = controller.getRingBufferFrames();
        const deltaFrames = Math.max(2, controller.getSnapshot().metrics.sampledFrames - startBufferLen);
        const slice = frames.slice(-Math.min(frames.length, Math.max(deltaFrames, 30)));

        void (async () => {
          try {
            if (slice.length < 2 || !config.model_version || !config.extractor_id) {
              const outcome = evaluateSingleTrial(currentStep, "INVALID_INPUT", null);
              appendTrial(protocol, {
                trialId: crypto.randomUUID(),
                stepId: currentStep.id,
                stepTitle: currentStep.title,
                category: currentStep.category,
                expectedOutcome: currentStep.expectedOutcome,
                expectedLabel: currentStep.expectedLabel ?? null,
                decision: "INVALID_INPUT",
                predictedLabel: null,
                reason: "insufficient_frames",
                confidence: null,
                margin: null,
                energy: null,
                topK: [],
                e2eMs: 0,
                endpointWaitMs: 0,
                inferenceMs: 0,
                processingMs: 0,
                frameCount: slice.length,
                passed: outcome.passed,
                statusNote: outcome.statusNote,
                recordedAt: new Date().toISOString(),
              });
              return;
            }

            const t0 = slice[0].timestampMs;
            const scratch = new Float32Array(49 * 2);
            const timestampsMs = slice.map((f, idx) =>
              idx === 0 ? 0 : Math.max(idx, Math.round(f.timestampMs - t0)),
            );
            const landmarks = slice.map((f) => {
              scratch.set(f.landmarks);
              return formatXy49Landmarks(scratch);
            });
            const mask = slice.map((f) => formatXy49Mask(f.mask));
            const payload: WordPredictRequest = {
              attempt_id: crypto.randomUUID(),
              model_version: config.model_version,
              feature_version: config.feature_version,
              extractor_id: config.extractor_id,
              final: true,
              orientation: "unmirrored",
              width: slice[0].width,
              height: slice[0].height,
              timestamps_ms: timestampsMs,
              landmarks,
              mask,
            };

            const evalStart = performance.now();
            const res = await runBrowserWordPrediction(payload);
            const roundtripMs = Math.round((performance.now() - evalStart) * 100) / 100;
            const outcome = evaluateSingleTrial(currentStep, res.decision, res.label);

            appendTrial(protocol, {
              trialId: crypto.randomUUID(),
              stepId: currentStep.id,
              stepTitle: currentStep.title,
              category: currentStep.category,
              expectedOutcome: currentStep.expectedOutcome,
              expectedLabel: currentStep.expectedLabel ?? null,
              decision: res.decision,
              predictedLabel: res.label,
              reason: res.reason,
              confidence: res.confidence,
              margin: res.margin,
              energy: res.energy,
              topK: res.top_k,
              e2eMs: roundtripMs,
              endpointWaitMs: 0,
              inferenceMs: res.inference_ms,
              processingMs: res.processing_ms,
              frameCount: slice.length,
              passed: outcome.passed,
              statusNote: outcome.statusNote,
              recordedAt: new Date().toISOString(),
              ...(metadata.includeLandmarks
                ? {
                    rawSequence: {
                      width: payload.width,
                      height: payload.height,
                      timestamps_ms: payload.timestamps_ms,
                      landmarks: payload.landmarks,
                      mask: payload.mask,
                    },
                  }
                : {}),
            });

            if (autoAdvance) {
              setStepIndex((prev) => Math.min(prev + 1, Math.max(0, steps.length - 1)));
            }
          } finally {
            if (mountedRef.current) {
              setWindowCapturing(false);
              setWindowRemainingMs(0);
            }
          }
        })();
      }
    }, 100);
  }, [
    appendTrial,
    autoAdvance,
    config,
    currentStep,
    metadata.includeLandmarks,
    protocol,
    steps.length,
    windowCapturing,
  ]);

  const handleFinishLiveStream = useCallback(() => {
    if (!currentStep || !currentStep.expectedSequence) return;
    setStreamRecording(false);
    const evalRes = evaluateStreamSequence(currentStep.expectedSequence, streamObserved);
    const e2eAvg =
      streamTimings.length > 0
        ? Math.round(
            (streamTimings.reduce((acc, item) => acc + item.e2eMs, 0) / streamTimings.length) *
              100,
          ) / 100
        : null;
    const infAvg =
      streamTimings.length > 0
        ? Math.round(
            (streamTimings.reduce((acc, item) => acc + item.inferenceMs, 0) /
              streamTimings.length) *
              100,
          ) / 100
        : null;

    appendTrial("live-stream", {
      trialId: crypto.randomUUID(),
      stepId: currentStep.id,
      stepTitle: currentStep.title,
      category: currentStep.category,
      expectedOutcome: "STREAM_SEQUENCE",
      expectedLabel: null,
      expectedSequence: [...currentStep.expectedSequence],
      observedSequence: [...streamObserved],
      decision: streamObserved.length > 0 ? "RECOGNIZED" : "NO_TRIGGER",
      predictedLabel: streamObserved.join(" → ") || null,
      reason: null,
      confidence: null,
      margin: null,
      energy: null,
      topK: [],
      e2eMs: e2eAvg,
      endpointWaitMs: null,
      inferenceMs: infAvg,
      processingMs: null,
      frameCount: streamObserved.length,
      passed: evalRes.passed,
      statusNote: evalRes.statusNote,
      streamStats: {
        matchedCount: evalRes.matchedCount,
        expectedCount: evalRes.expectedCount,
        duplicateCount: evalRes.duplicateCount,
        extraCount: evalRes.extraCount,
      },
      recordedAt: new Date().toISOString(),
    });
    setStreamObserved([]);
    setStreamTimings([]);
    if (autoAdvance) {
      setStepIndex((prev) => Math.min(prev + 1, Math.max(0, steps.length - 1)));
    }
  }, [appendTrial, autoAdvance, currentStep, steps.length, streamObserved, streamTimings]);

  const buildExportPayload = useCallback((): ExportedLiveEvalSession => {
    const cleanMeta = {
      signerCode: sanitizeMetadataText(metadata.signerCode, "P01", 24),
      lighting: metadata.lighting,
      background: metadata.background,
      distance: metadata.distance,
      deviceLabel: sanitizeMetadataText(metadata.deviceLabel, "Browser", 32),
      unseenPreset: metadata.unseenPreset,
    };
    return {
      format: "signify-live-eval-session-v1",
      exportedAt: new Date().toISOString(),
      protocol,
      modelVersion: config?.model_version ?? null,
      featureVersion: config?.feature_version ?? null,
      architecture: config?.architecture ?? null,
      inferenceDevice: config?.inference_device ?? null,
      metadata: cleanMeta,
      telemetry: {
        coldStartMs: streamSnapshot.metrics.coldStartMs ?? null,
        extractFps: streamSnapshot.metrics.extractFps ?? null,
        extractMsP95: streamSnapshot.metrics.extractMsP95 ?? null,
        sampledFrames: streamSnapshot.metrics.sampledFrames,
        droppedWhileExtracting: streamSnapshot.metrics.droppedWhileExtracting,
        userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
      },
      summary: sessionSummary,
      trials: [...currentTrials].reverse(),
    };
  }, [config, currentTrials, metadata, protocol, sessionSummary, streamSnapshot.metrics]);

  const triggerDownload = useCallback((content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleExportJson = useCallback(() => {
    const payload = buildExportPayload();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    triggerDownload(
      `${JSON.stringify(payload, null, 2)}\n`,
      `signify-eval-${protocol}-${payload.metadata.signerCode}-${stamp}.json`,
      "application/json",
    );
    toast.success("Laporan sesi JSON berhasil diunduh.");
  }, [buildExportPayload, protocol, triggerDownload]);

  const handleExportCsv = useCallback(() => {
    const payload = buildExportPayload();
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    triggerDownload(
      serializeEvalCsv(payload),
      `signify-eval-${protocol}-${payload.metadata.signerCode}-${stamp}.csv`,
      "text/csv;charset=utf-8",
    );
    toast.success("Tabel hasil CSV berhasil diunduh.");
  }, [buildExportPayload, protocol, triggerDownload]);

  const handleCopyMarkdown = useCallback(async () => {
    const md = serializeEvalMarkdown(buildExportPayload());
    try {
      await navigator.clipboard.writeText(md);
      toast.success("Ringkasan Markdown disalin ke clipboard.");
    } catch {
      toast.error("Gagal menyalin ke clipboard; gunakan tombol Unduh JSON/CSV.");
    }
  }, [buildExportPayload]);

  const latestTrial = currentTrials[0] ?? null;
  const serviceReady = Boolean(config?.ready);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-cohere-canvas text-cohere-ink">
      <div className="workspace-page-container flex flex-1 flex-col gap-5 py-5">
        {/* Header */}
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-cohere-hairline pb-4">
          <div className="min-w-0 max-w-3xl space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/recognize?mode=words"
                onClick={() => stopCameraSession()}
                className="inline-flex items-center gap-1.5 rounded-full border border-cohere-hairline px-3 py-1 text-xs font-medium text-cohere-body-muted transition hover:border-cohere-ink/30 hover:text-cohere-ink"
              >
                <ArrowLeft className="size-3.5" aria-hidden="true" />
                <span>Kembali ke Pengenalan Kata</span>
              </Link>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#003c33] px-2.5 py-1 font-mono text-[11px] text-[#edfce9]">
                <FlaskConical className="size-3" aria-hidden="true" />
                <span>
                  {config?.model_version ?? DEFAULT_WORD_MODEL_VERSION} · ONNX Lokal · Tidak Masuk Riwayat
                </span>
              </span>
            </div>
            <h1 className="font-display text-2xl leading-tight tracking-[-0.02em] text-cohere-ink sm:text-3xl">
              Lab Pengujian AI Kamera Live (40 Kata BISINDO)
            </h1>
            <p className="text-sm leading-relaxed text-cohere-body-muted">
              Ikuti panduan langkah di layar untuk menguji ketahanan model pada pemeraga baru,
              variasi pencahayaan/latar, gestur asing (U-01), gerakan terpotong (U-02), oklusi
              (U-03), dan stream kontinu 5 kata. Hasil otomatis dihitung beserta Wilson 95% CI dan
              latensi E2E.
            </p>
          </div>
        </header>

        {configError && (
          <div
            role="alert"
            className="rounded-xl border border-cohere-coral/40 bg-cohere-coral/10 p-4 text-sm text-cohere-ink"
          >
            Gagal memuat manifest model <code>{DEFAULT_WORD_MODEL_VERSION}</code>. Muat ulang halaman atau pastikan
            aset ONNX tersedia di <code>/models/bisindo-words/manifest.json</code>.
          </div>
        )}

        {/* Protocol Tabs */}
        <section aria-label="Pilih protokol pengujian" className="space-y-2.5">
          <div className="flex flex-wrap gap-2">
            {EVAL_PROTOCOLS.map((item) => {
              const active = item.id === protocol;
              const count = trialsByProtocol[item.id].length;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setProtocol(item.id);
                    setStepIndex(0);
                    setStreamRecording(false);
                    setStreamObserved([]);
                    setStreamTimings([]);
                  }}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium transition",
                    active
                      ? "border-[#003c33] bg-[#003c33] text-[#edfce9]"
                      : "border-cohere-hairline bg-cohere-surface text-cohere-ink hover:border-cohere-ink/30",
                  )}
                >
                  <span>{item.shortTitle}</span>
                  {count > 0 && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 font-mono text-[10px]",
                        active ? "bg-white/20 text-white" : "bg-cohere-stone text-cohere-body-muted",
                      )}
                    >
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cohere-hairline bg-cohere-surface px-4 py-3 text-xs">
            <div className="space-y-0.5">
              <p className="font-semibold text-cohere-ink">
                <span className="mr-2 rounded bg-cohere-stone px-1.5 py-0.5 font-mono text-[10px]">
                  {currentProtocolDef.badge}
                </span>
                {currentProtocolDef.title}
              </p>
              <p className="text-cohere-body-muted">{currentProtocolDef.description}</p>
            </div>
            <span className="font-mono text-[11px] text-cohere-green dark:text-[#b8f5cf]">
              {currentProtocolDef.targetSummary}
            </span>
          </div>
        </section>

        {/* Session Condition Metadata */}
        <section
          aria-label="Metadata kondisi pengujian"
          className="grid grid-cols-2 gap-3 rounded-xl border border-cohere-hairline bg-cohere-surface p-3.5 sm:grid-cols-3 lg:grid-cols-6"
        >
          <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
            <span>Kode Pemeraga (Anonim)</span>
            <input
              type="text"
              value={metadata.signerCode}
              maxLength={24}
              onChange={(e) =>
                setMetadata((prev) => ({ ...prev, signerCode: e.target.value }))
              }
              placeholder="P01"
              className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 font-mono text-xs text-cohere-ink"
            />
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
            <span>Pencahayaan</span>
            <select
              value={metadata.lighting}
              onChange={(e) =>
                setMetadata((prev) => ({
                  ...prev,
                  lighting: e.target.value as LightingCondition,
                }))
              }
              className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 text-xs text-cohere-ink"
            >
              <option value="bright">Terang (normal)</option>
              <option value="dim">Redup</option>
              <option value="backlight">Backlight (lawan cahaya)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
            <span>Latar Belakang</span>
            <select
              value={metadata.background}
              onChange={(e) =>
                setMetadata((prev) => ({
                  ...prev,
                  background: e.target.value as BackgroundCondition,
                }))
              }
              className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 text-xs text-cohere-ink"
            >
              <option value="plain">Polos</option>
              <option value="cluttered">Ramai / Kompleks</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
            <span>Jarak & Sudut</span>
            <select
              value={metadata.distance}
              onChange={(e) =>
                setMetadata((prev) => ({
                  ...prev,
                  distance: e.target.value as DistanceCondition,
                }))
              }
              className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 text-xs text-cohere-ink"
            >
              <option value="normal">Normal (~1 m)</option>
              <option value="near">Dekat</option>
              <option value="far">Jauh</option>
              <option value="angled">Sudut Miring</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
            <span>Label Perangkat</span>
            <input
              type="text"
              value={metadata.deviceLabel}
              maxLength={32}
              onChange={(e) =>
                setMetadata((prev) => ({ ...prev, deviceLabel: e.target.value }))
              }
              className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 font-mono text-xs text-cohere-ink"
            />
          </label>

          {protocol === "unseen-signer" ? (
            <label className="flex flex-col gap-1 text-[11px] font-medium text-cohere-body-muted">
              <span>Preset Daftar Kata</span>
              <select
                value={metadata.unseenPreset}
                onChange={(e) => {
                  setMetadata((prev) => ({
                    ...prev,
                    unseenPreset: e.target.value as UnseenPreset,
                  }));
                  setStepIndex(0);
                }}
                className="rounded-lg border border-cohere-hairline bg-cohere-canvas px-2.5 py-1.5 text-xs text-cohere-ink"
              >
                <option value="pilot10">Pilot 10 Kata Representatif</option>
                <option value="full40">40 Kata Penuh</option>
              </select>
            </label>
          ) : (
            <label className="flex items-center gap-2 self-end pb-1.5 text-xs text-cohere-ink">
              <input
                type="checkbox"
                checked={metadata.includeLandmarks}
                onChange={(e) =>
                  setMetadata((prev) => ({
                    ...prev,
                    includeLandmarks: e.target.checked,
                  }))
                }
                className="size-4 accent-[#003c33]"
              />
              <span>Sertakan landmark di JSON</span>
            </label>
          )}
        </section>

        {/* Main 2-Column Lab Layout */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Left: Guided Step Prompt + Live Camera */}
          <div className="space-y-4 lg:col-span-7">
            {/* Active Prompt Card */}
            {currentStep && (
              <section className="space-y-3 rounded-2xl border border-cohere-hairline bg-cohere-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-[#003c33] px-2.5 py-0.5 font-mono text-[11px] text-[#edfce9]">
                      Langkah {safeStepIndex + 1} / {steps.length}
                    </span>
                    <span className="rounded-full border border-cohere-hairline px-2.5 py-0.5 text-[11px] text-cohere-body-muted">
                      {currentStep.category}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={safeStepIndex === 0}
                      onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
                      aria-label="Langkah sebelumnya"
                    >
                      <ChevronLeft className="size-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={safeStepIndex >= steps.length - 1}
                      onClick={() =>
                        setStepIndex((prev) => Math.min(steps.length - 1, prev + 1))
                      }
                      aria-label="Langkah berikutnya"
                    >
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                {/* Progress bar */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-cohere-stone">
                  <div
                    className="h-full rounded-full bg-[#003c33] transition-all"
                    style={{ width: `${((safeStepIndex + 1) / steps.length) * 100}%` }}
                  />
                </div>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <h2 className="font-display text-xl font-semibold text-cohere-ink sm:text-2xl">
                      {currentStep.title}
                    </h2>
                    <p className="text-xs leading-relaxed text-cohere-body-muted sm:text-sm">
                      {currentStep.instruction}
                    </p>

                    {currentStep.expectedSequence && (
                      <div className="mt-2 space-y-2 rounded-xl border border-cohere-hairline bg-cohere-canvas p-3">
                        <p className="font-mono text-[10px] uppercase tracking-wider text-cohere-body-muted">
                          Urutan Target (5 Kata):
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {currentStep.expectedSequence.map((word, idx) => (
                            <span
                              key={`${word}-${idx}`}
                              className="rounded-lg border border-cohere-hairline bg-cohere-surface px-2.5 py-1 font-display text-sm font-medium text-cohere-ink"
                            >
                              {idx + 1}. {word}
                            </span>
                          ))}
                        </div>
                        <p className="font-mono text-[10px] uppercase tracking-wider text-cohere-body-muted">
                          Tertangkap Otomatis ({streamObserved.length}):{" "}
                          <span className="text-cohere-ink">
                            {streamObserved.length > 0 ? streamObserved.join(" → ") : "—"}
                          </span>
                        </p>
                      </div>
                    )}
                  </div>

                  {currentStep.referenceWord && (
                    <div className="w-full shrink-0 sm:w-44">
                      <button
                        type="button"
                        onClick={() => setShowRefVideo((v) => !v)}
                        className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-cohere-body-muted hover:text-cohere-ink"
                      >
                        <Video className="size-3.5" aria-hidden="true" />
                        <span>{showRefVideo ? "Sembunyikan video contoh" : "Lihat video contoh"}</span>
                      </button>
                      {showRefVideo && (
                        <WordReferenceVideo
                          label={currentStep.referenceWord}
                          mode="compact"
                          className="rounded-xl border border-cohere-hairline"
                        />
                      )}
                    </div>
                  )}
                </div>

                {/* Action controls for current step */}
                <div className="flex flex-wrap items-center gap-2 border-t border-cohere-hairline pt-3">
                  {protocol === "live-stream" ? (
                    <>
                      {!streamRecording ? (
                        <Button
                          type="button"
                          size="sm"
                          disabled={cameraPhase !== "active"}
                          onClick={() => {
                            setStreamObserved([]);
                            setStreamTimings([]);
                            setStreamRecording(true);
                          }}
                          className="gap-1.5 bg-[#003c33] text-[#edfce9] hover:bg-[#005246]"
                        >
                          <Play className="size-3.5" aria-hidden="true" />
                          <span>Mulai Rekam Rangkaian 5 Kata</span>
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          onClick={handleFinishLiveStream}
                          className="gap-1.5 bg-cohere-coral text-white hover:opacity-90"
                        >
                          <Square className="size-3.5" aria-hidden="true" />
                          <span>Selesai & Nilai Rangkaian</span>
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      <Button
                        type="button"
                        variant={captureArmed ? "default" : "outline"}
                        size="sm"
                        onClick={() => setCaptureArmed((v) => !v)}
                        className={cn(
                          "gap-1.5",
                          captureArmed && "bg-[#003c33] text-[#edfce9] hover:bg-[#005246]",
                        )}
                      >
                        <span>
                          {captureArmed
                            ? "Tangkap Otomatis: AKTIF"
                            : "Tangkap Otomatis: JEDA"}
                        </span>
                      </Button>

                      {currentStep.supportsWindowCapture && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={cameraPhase !== "active" || windowCapturing}
                          onClick={runFixedWindowCapture}
                          className="gap-1.5"
                        >
                          <Timer className="size-3.5" aria-hidden="true" />
                          <span>
                            {windowCapturing
                              ? `Merekam... ${(windowRemainingMs / 1000).toFixed(1)} dtk`
                              : `Tangkap Jendela ${((currentStep.windowDurationMs ?? 3000) / 1000).toFixed(1)} Detik`}
                          </span>
                        </Button>
                      )}
                    </>
                  )}

                  <label className="ml-auto flex items-center gap-1.5 text-xs text-cohere-body-muted">
                    <input
                      type="checkbox"
                      checked={autoAdvance}
                      onChange={(e) => setAutoAdvance(e.target.checked)}
                      className="size-3.5 accent-[#003c33]"
                    />
                    <span>Lanjut otomatis setelah tercatat</span>
                  </label>
                </div>
              </section>
            )}

            {/* Live Camera Console */}
            <WordCameraConsole
              ref={cameraRef}
              phase={cameraPhase}
              segmenterState={streamSnapshot.segmenterState}
              isPredicting={streamSnapshot.isPredicting}
              hasPendingSegment={streamSnapshot.hasPendingSegment}
              activeSegmentFrames={streamSnapshot.activeSegmentFrames}
              isMirrored={isMirrored}
              hasMultipleCameras={hasMultipleCameras}
              serviceReady={serviceReady && !configLoading}
              liveLandmarks={liveLandmarks}
              showLandmarks
              showScanline
              liveCaption={liveCaption}
              quietProgress={streamSnapshot.quietProgress}
              isHoldingQuiet={streamSnapshot.isHoldingQuiet}
              practiceTargetWord={currentStep?.expectedLabel ?? null}
              onStartCamera={() => void startCameraSession({ deviceId: selectedDeviceId })}
              onStopCamera={stopCameraSession}
              onToggleMirror={toggleMirrored}
              onFlipCamera={handleFlipCamera}
            />
          </div>

          {/* Right: Real-Time Metrics, Last Result, Export & Log */}
          <div className="space-y-4 lg:col-span-5">
            {/* Live Summary Card */}
            <section className="space-y-3 rounded-2xl border border-cohere-hairline bg-cohere-surface p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-semibold text-cohere-ink">
                  Metrik Sesi Langsung
                </h2>
                <span className="font-mono text-xs text-cohere-body-muted">
                  {sessionSummary.totalTrials} percobaan
                </span>
              </div>

              <div className="space-y-2 rounded-xl border border-cohere-hairline bg-cohere-canvas p-3 text-xs">
                <div>
                  <p className="text-[11px] text-cohere-body-muted">
                    {sessionSummary.primaryMetricLabel}
                  </p>
                  <p className="font-mono text-sm font-semibold text-cohere-ink">
                    {formatInterval(sessionSummary.primaryMetric)}
                  </p>
                </div>
                {sessionSummary.secondaryMetricLabel && sessionSummary.secondaryMetric && (
                  <div className="border-t border-cohere-hairline pt-2">
                    <p className="text-[11px] text-cohere-body-muted">
                      {sessionSummary.secondaryMetricLabel}
                    </p>
                    <p className="font-mono text-xs font-medium text-cohere-ink">
                      {formatInterval(sessionSummary.secondaryMetric)}
                    </p>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2 text-center font-mono text-xs">
                <div className="rounded-xl border border-cohere-hairline bg-cohere-canvas p-2.5">
                  <p className="text-[10px] text-cohere-body-muted">E2E P50 / P95</p>
                  <p className="mt-0.5 font-semibold text-cohere-ink">
                    {sessionSummary.e2eP50Ms ?? "—"} / {sessionSummary.e2eP95Ms ?? "—"} ms
                  </p>
                </div>
                <div className="rounded-xl border border-cohere-hairline bg-cohere-canvas p-2.5">
                  <p className="text-[10px] text-cohere-body-muted">Actual FPS</p>
                  <p className="mt-0.5 font-semibold text-cohere-ink">
                    {streamSnapshot.metrics.extractFps ?? "—"} fps
                  </p>
                </div>
                <div className="rounded-xl border border-cohere-hairline bg-cohere-canvas p-2.5">
                  <p className="text-[10px] text-cohere-body-muted">Cold Start</p>
                  <p className="mt-0.5 font-semibold text-cohere-ink">
                    {streamSnapshot.metrics.coldStartMs
                      ? `${Math.round(streamSnapshot.metrics.coldStartMs)} ms`
                      : "—"}
                  </p>
                </div>
              </div>

              {/* Latest Trial Outcome */}
              {latestTrial && (
                <div
                  className={cn(
                    "rounded-xl border p-3 text-xs",
                    latestTrial.passed
                      ? "border-emerald-600/30 bg-emerald-500/10"
                      : "border-cohere-coral/40 bg-cohere-coral/10",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-cohere-ink">
                      {latestTrial.passed ? (
                        <CheckCircle2 className="size-4 text-emerald-600" aria-hidden="true" />
                      ) : (
                        <XCircle className="size-4 text-cohere-coral" aria-hidden="true" />
                      )}
                      <span>
                        {latestTrial.passed ? "PASS" : "FAIL"} · {latestTrial.stepTitle}
                      </span>
                    </span>
                    <span className="font-mono text-[11px]">{latestTrial.decision}</span>
                  </div>
                  <p className="mt-1 text-cohere-body-muted">{latestTrial.statusNote}</p>
                  <div className="mt-1.5 flex flex-wrap gap-3 font-mono text-[11px] text-cohere-body-muted">
                    <span>
                      Conf:{" "}
                      {latestTrial.confidence !== null
                        ? `${(latestTrial.confidence * 100).toFixed(1)}%`
                        : "—"}
                    </span>
                    <span>
                      Energy: {latestTrial.energy !== null ? latestTrial.energy.toFixed(2) : "—"}
                    </span>
                    <span>
                      E2E: {latestTrial.e2eMs !== null ? `${latestTrial.e2eMs.toFixed(0)} ms` : "—"}
                    </span>
                  </div>
                </div>
              )}

              {/* Export Buttons */}
              <div className="flex flex-wrap gap-2 border-t border-cohere-hairline pt-3">
                <Button
                  type="button"
                  size="xs"
                  disabled={currentTrials.length === 0}
                  onClick={handleExportJson}
                  className="gap-1.5 bg-[#003c33] text-[#edfce9] hover:bg-[#005246]"
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  <span>Unduh JSON</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={currentTrials.length === 0}
                  onClick={handleExportCsv}
                  className="gap-1.5"
                >
                  <FileSpreadsheet className="size-3.5" aria-hidden="true" />
                  <span>Unduh CSV</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={currentTrials.length === 0}
                  onClick={() => void handleCopyMarkdown()}
                  className="gap-1.5"
                >
                  <Copy className="size-3.5" aria-hidden="true" />
                  <span>Salin Markdown</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={currentTrials.length === 0}
                  onClick={() => {
                    setTrialsByProtocol((prev) => ({ ...prev, [protocol]: [] }));
                    setStepIndex(0);
                  }}
                  className="ml-auto gap-1 text-cohere-body-muted hover:text-cohere-ink"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  <span>Reset</span>
                </Button>
              </div>
            </section>

            {/* Trial History List */}
            <section className="rounded-2xl border border-cohere-hairline bg-cohere-surface p-4">
              <h3 className="mb-2.5 font-display text-sm font-semibold text-cohere-ink">
                Log Percobaan Protokol Ini ({currentTrials.length})
              </h3>
              {currentTrials.length === 0 ? (
                <p className="py-6 text-center text-xs text-cohere-body-muted">
                  Belum ada percobaan tercatat. Aktifkan kamera di sebelah kiri, lalu ikuti
                  instruksi langkah aktif.
                </p>
              ) : (
                <ul className="max-h-[380px] divide-y divide-cohere-hairline overflow-y-auto pr-1">
                  {currentTrials.map((trial) => (
                    <li
                      key={trial.trialId}
                      className="flex items-start justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold",
                              trial.passed
                                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                : "bg-cohere-coral/15 text-cohere-coral",
                            )}
                          >
                            {trial.passed ? "PASS" : "FAIL"}
                          </span>
                          <span className="truncate font-medium text-cohere-ink">
                            {trial.stepTitle}
                          </span>
                        </div>
                        <p className="text-[11px] text-cohere-body-muted">{trial.statusNote}</p>
                        <p className="font-mono text-[10px] text-cohere-body-muted">
                          {trial.decision}
                          {trial.predictedLabel ? ` · ${trial.predictedLabel}` : ""}
                          {trial.confidence !== null
                            ? ` · ${(trial.confidence * 100).toFixed(0)}%`
                            : ""}
                          {trial.e2eMs !== null ? ` · ${trial.e2eMs.toFixed(0)}ms` : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        aria-label={`Hapus log ${trial.stepTitle}`}
                        onClick={() =>
                          setTrialsByProtocol((prev) => ({
                            ...prev,
                            [protocol]: prev[protocol].filter((x) => x.trialId !== trial.trialId),
                          }))
                        }
                        className="shrink-0 rounded p-1 text-cohere-body-muted hover:bg-cohere-stone hover:text-cohere-ink"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
