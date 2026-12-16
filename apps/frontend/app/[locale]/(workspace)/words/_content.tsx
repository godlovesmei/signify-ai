"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  Grid2X2,
  Layers,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import WordCameraConsole, {
  type WordCameraConsoleHandle,
  type WordCameraPhase,
  type WordLiveCaption,
} from "@/components/features/words/WordCameraConsole";
import WordDecisionPanel from "@/components/features/words/WordDecisionPanel";
import WordDiagnosticsDrawer from "@/components/features/words/WordDiagnosticsDrawer";
import WordHistoryList from "@/components/features/words/WordHistoryList";
import WordPhraseBar from "@/components/features/words/WordPhraseBar";
import WordVocabularyModal from "@/components/features/words/WordVocabularyModal";
import { Button } from "@/components/ui/Button";
import { useAccessibilityPrefs } from "@/hooks/useAccessibilityPrefs";
import {
  classifyCameraError,
  useCameraStream,
  type CameraFacing,
} from "@/hooks/useCameraStream";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { getLocaleConfig, type Locale } from "@/i18n/config";
import { useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import {
  parseDelegatePreference,
  type ExtractorDelegatePreference,
} from "@/lib/words/extractorConfig";
import {
  wordApi,
  type WordConfigResponse,
  type WordPredictionResponse,
} from "@/lib/words/wordApi";
import {
  createWordExtractorRuntime,
  type WordExtractorRuntime,
} from "@/lib/words/wordExtractorRuntime";
import {
  WordStreamController,
  type WordStreamSnapshot,
} from "@/lib/words/wordStreamController";

type MobileTab = "compose" | "history";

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

interface WordsPageContentProps {
  embedded?: boolean;
}

export default function WordsPageContent({ embedded = false }: WordsPageContentProps = {}) {
  const t = useTranslations("workspace.words");
  const contribT = useTranslations("workspace.contributions");
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const router = useRouter();
  const prefs = useAccessibilityPrefs();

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

  const { isSpeaking, isTtsError, speak, resetTtsState } = useSpeechSynthesis({
    lang: localeConfig.ttsLang,
    rate: prefs.ttsSpeed,
    volume: prefs.ttsVolume,
  });

  const [config, setConfig] = useState<WordConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState(false);

  const [events, setEvents] = useState<WordPredictionResponse[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);

  const [cameraPhase, setCameraPhase] = useState<WordCameraPhase>("idle");
  const [runtimeKind, setRuntimeKind] = useState<"worker" | "main" | null>(null);
  const [delegatePreference, setDelegatePreference] =
    useState<ExtractorDelegatePreference>("auto");

  const [streamSnapshot, setStreamSnapshot] = useState<WordStreamSnapshot>(INITIAL_SNAPSHOT);
  const [phraseWords, setPhraseWords] = useState<string[]>([]);
  const [mobileTab, setMobileTab] = useState<MobileTab>("compose");

  const [vocabModalOpen, setVocabModalOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [showScanline, setShowScanline] = useState(true);
  const [dismissedEventId, setDismissedEventId] = useState<string | null>(null);
  const [liveCaption, setLiveCaption] = useState<WordLiveCaption | null>(null);
  const [justRecognized, setJustRecognized] = useState(false);

  const cameraRef = useRef<WordCameraConsoleHandle>(null);
  const extractorRef = useRef<WordExtractorRuntime | null>(null);
  const controllerRef = useRef<WordStreamController | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const committedEventIdsRef = useRef(new Set<string>());
  const prevDeviceIdRef = useRef(selectedDeviceId);
  const captionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recognizedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const delegatePreferenceRef = useRef<ExtractorDelegatePreference>("auto");

  const showTransientCaption = useCallback((caption: WordLiveCaption, durationMs = 2600) => {
    if (captionTimerRef.current) clearTimeout(captionTimerRef.current);
    setLiveCaption(caption);
    captionTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setLiveCaption(null);
      }
    }, durationMs);
  }, []);

  const flashRecognizedStep = useCallback(() => {
    if (recognizedTimerRef.current) clearTimeout(recognizedTimerRef.current);
    setJustRecognized(true);
    recognizedTimerRef.current = setTimeout(() => {
      if (mountedRef.current) {
        setJustRecognized(false);
      }
    }, 1800);
  }, []);

  const loadConfig = useCallback(async (signal?: AbortSignal) => {
    setConfigLoading(true);
    setConfigError(false);
    try {
      const value = await wordApi.getConfig(signal);
      if (signal?.aborted) return;
      setConfig(value);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      if (signal?.aborted) return;
      setConfig(null);
      setConfigError(true);
    } finally {
      if (!signal?.aborted) setConfigLoading(false);
    }
  }, []);

  const loadEvents = useCallback(
    async (offset = 0, append = false, signal?: AbortSignal) => {
      setEventsLoading(true);
      setEventsError(false);
      try {
        const page = await wordApi.listEvents(20, offset, signal);
        if (signal?.aborted) return;
        setEvents((prev) => {
          if (!append) return page.items;
          const seen = new Set(prev.map((item) => item.event_id));
          return [...prev, ...page.items.filter((item) => !seen.has(item.event_id))];
        });
        setNextOffset(page.next_offset);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (signal?.aborted) return;
        setEventsError(true);
      } finally {
        if (!signal?.aborted) setEventsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    void loadConfig(controller.signal);
    void loadEvents(0, false, controller.signal);

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("contributed")) {
        toast.success(contribT("reviewStages"), { id: "word-contributed-notice" });
      }
      const parsedDelegate = parseDelegatePreference(params.get("delegate"));
      delegatePreferenceRef.current = parsedDelegate;
      setDelegatePreference(parsedDelegate);
    }

    return () => {
      mountedRef.current = false;
      controller.abort();
      if (captionTimerRef.current) clearTimeout(captionTimerRef.current);
      if (recognizedTimerRef.current) clearTimeout(recognizedTimerRef.current);
    };
  }, [contribT, loadConfig, loadEvents]);

  const stopSessionResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    controllerRef.current?.resetSession();
    controllerRef.current = null;

    stopStream(cameraRef.current?.videoElement);

    extractorRef.current?.close();
    extractorRef.current = null;
    setRuntimeKind(null);
    cameraRef.current?.drawLandmarks(null);
    setLiveCaption(null);
    setJustRecognized(false);
  }, [stopStream]);

  useEffect(() => {
    return () => {
      stopSessionResources();
    };
  }, [stopSessionResources]);

  const startLoop = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const tick = () => {
      if (!mountedRef.current) return;
      const video = cameraRef.current?.videoElement;
      const controller = controllerRef.current;

      if (
        controller &&
        video &&
        !document.hidden &&
        video.readyState >= 2 &&
        video.videoWidth >= 16 &&
        video.videoHeight >= 16
      ) {
        void controller
          .processFrame(video, performance.now(), video.videoWidth, video.videoHeight)
          .then((processed) => {
            if (!processed || !mountedRef.current || controllerRef.current !== controller) return;
            const latest =
              typeof controller.getLatestRingBufferFrame === "function"
                ? controller.getLatestRingBufferFrame()
                : controller.getRingBufferFrames().at(-1);
            if (latest) {
              cameraRef.current?.drawLandmarks({ landmarks: latest.landmarks, mask: latest.mask });
            }
          })
          .catch(() => undefined);
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const handlePrediction = useCallback(
    (prediction: WordPredictionResponse) => {
      if (!mountedRef.current) return;
      setDismissedEventId(null);

      if (
        prediction.decision === "RECOGNIZED" &&
        prediction.label &&
        !committedEventIdsRef.current.has(prediction.event_id)
      ) {
        committedEventIdsRef.current.add(prediction.event_id);
        setPhraseWords((prev) => [...prev, prediction.label!]);
        flashRecognizedStep();
        showTransientCaption(
          {
            id: prediction.event_id,
            kind: "recognized",
            word: prediction.label,
            confidence: prediction.confidence ?? undefined,
          },
          3200,
        );
      } else if (prediction.decision === "UNRECOGNIZED") {
        showTransientCaption({
          id: prediction.event_id,
          kind: "unrecognized",
        });
      } else if (prediction.decision === "INVALID_INPUT") {
        showTransientCaption({
          id: prediction.event_id,
          kind: "invalid",
        });
      }

      setEvents((prev) => {
        const existingIndex = prev.findIndex((item) => item.event_id === prediction.event_id);
        if (existingIndex === -1) {
          return [prediction, ...prev];
        }
        const next = [...prev];
        next[existingIndex] = prediction;
        return next;
      });
    },
    [flashRecognizedStep, showTransientCaption],
  );

  const startCameraSession = useCallback(
    async (
      options: {
        facingMode?: CameraFacing;
        deviceId?: string;
        delegate?: ExtractorDelegatePreference;
      } = {},
    ) => {
      if (!config?.ready) return;
      stopSessionResources();
      setCameraPhase("requesting");
      setStreamSnapshot(INITIAL_SNAPSHOT);
      setDismissedEventId(null);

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
      const initStartedMs = performance.now();
      const targetDelegate = options.delegate ?? delegatePreferenceRef.current;
      try {
        const [extractor] = await Promise.all([
          createWordExtractorRuntime({ delegate: targetDelegate }),
          wordApi.preloadModel?.().catch(() => null) ?? Promise.resolve(null),
        ]);
        const coldStartMs = Math.max(0, performance.now() - initStartedMs);
        if (!mountedRef.current || streamRef.current !== stream) {
          extractor.close();
          return;
        }
        extractorRef.current = extractor;
        setRuntimeKind(extractor.kind);

        const controller = new WordStreamController({
          config,
          extractor,
          coldStartMs,
          onStateChange: (snapshot) => {
            if (!mountedRef.current) return;
            if (snapshot.segmenterState === "COLLECTING" || snapshot.isPredicting) {
              if (recognizedTimerRef.current) {
                clearTimeout(recognizedTimerRef.current);
                recognizedTimerRef.current = null;
              }
              setJustRecognized(false);
            }
            setStreamSnapshot(snapshot);
          },
          onPrediction: handlePrediction,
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
    [config, facingMode, handlePrediction, openStream, startLoop, stopSessionResources, streamRef],
  );

  useEffect(() => {
    if (prevDeviceIdRef.current === selectedDeviceId) return;
    prevDeviceIdRef.current = selectedDeviceId;
    if (cameraPhase === "active" && selectedDeviceId) {
      void startCameraSession({ deviceId: selectedDeviceId });
    }
  }, [cameraPhase, selectedDeviceId, startCameraSession]);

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

  const handleChangeDelegatePreference = useCallback(
    (next: ExtractorDelegatePreference) => {
      delegatePreferenceRef.current = next;
      setDelegatePreference(next);
      if (cameraPhase === "active") {
        void startCameraSession({ facingMode, delegate: next });
      }
    },
    [cameraPhase, facingMode, startCameraSession],
  );

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && controllerRef.current) {
        controllerRef.current.resetSession();
        cameraRef.current?.drawLandmarks(null);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const handleSpeak = useCallback(() => {
    speak(phraseWords.join(" "));
  }, [phraseWords, speak]);

  const handleRemoveWordAt = useCallback((index: number) => {
    setPhraseWords((prev) => prev.filter((_, idx) => idx !== index));
  }, []);

  const handleReplaceLastWord = useCallback(
    (replacement: string) => {
      setPhraseWords((prev) => {
        if (prev.length === 0) return [replacement];
        return [...prev.slice(0, -1), replacement];
      });
      showTransientCaption({
        id: `swap-${Date.now()}`,
        kind: "recognized",
        word: replacement,
      });
    },
    [showTransientCaption],
  );

  const handleAcceptCandidate = useCallback(
    (word: string) => {
      setPhraseWords((prev) => [...prev, word]);
      if (streamSnapshot.latestPrediction?.event_id) {
        setDismissedEventId(streamSnapshot.latestPrediction.event_id);
      }
      flashRecognizedStep();
      showTransientCaption({
        id: `confirm-${Date.now()}`,
        kind: "recognized",
        word,
      });
    },
    [flashRecognizedStep, showTransientCaption, streamSnapshot.latestPrediction?.event_id],
  );

  const handleAddWordFromHistory = useCallback((word: string) => {
    setPhraseWords((prev) => [...prev, word]);
  }, []);

  const handleDismissPrediction = useCallback(() => {
    if (streamSnapshot.latestPrediction?.event_id) {
      setDismissedEventId(streamSnapshot.latestPrediction.event_id);
    }
  }, [streamSnapshot.latestPrediction?.event_id]);

  const handlePracticeWordShortcut = useCallback(
    (word: string) => {
      stopSessionResources();
      setCameraPhase("idle");
      const params = new URLSearchParams({
        mode: "words",
        target: word,
        from: "vocab",
      });
      router.push(`/practice?${params.toString()}`);
    },
    [router, stopSessionResources],
  );

  const handleContributeHandoff = useCallback(
    ({ eventId, word }: { eventId?: string; word?: string }) => {
      // Stop camera, worker, and active prediction requests before navigating to Bunga's recorder.
      stopSessionResources();
      setCameraPhase("idle");

      const params = new URLSearchParams({ returnTo: "/recognize?mode=words" });
      if (eventId) {
        const matched = events.find((item) => item.event_id === eventId);
        if (matched?.persisted !== false) {
          params.set("recognition_event_id", eventId);
        }
      }
      if (word?.trim()) {
        params.set("word", word.trim());
      }
      router.push(`/contributions/new?${params.toString()}`);
    },
    [events, router, stopSessionResources],
  );

  const handleExportBenchmark = useCallback(() => {
    const controller = controllerRef.current;
    const extractor = extractorRef.current;
    const payload = controller
      ? controller.exportBenchmarkSession({
          runtimeKind,
          extractorDelegate: extractor?.delegate ?? null,
          extractorPoseStride: extractor?.poseStride ?? null,
          extractorInputResolution: extractor?.inputResolution ?? null,
          webglRenderer: extractor?.webglRenderer ?? null,
          delegateFallbackReason: extractor?.fallbackReason ?? null,
        })
      : {
          format: "signify-word-benchmark-v1" as const,
          exportedAt: new Date().toISOString(),
          modelVersion: config?.model_version ?? null,
          architecture: config?.architecture ?? null,
          featureVersion: config?.feature_version ?? null,
          inferenceDevice: config?.inference_device ?? null,
          runtimeKind,
          extractorDelegate: extractor?.delegate ?? null,
          extractorPoseStride: extractor?.poseStride ?? null,
          extractorInputResolution: extractor?.inputResolution ?? null,
          webglRenderer: extractor?.webglRenderer ?? null,
          delegateFallbackReason: extractor?.fallbackReason ?? null,
          segmentation: config?.stream?.segmentation,
          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
          metrics: streamSnapshot.metrics,
          attempts: [],
        };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    link.href = url;
    link.download = `signify-word-benchmark-${stamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(t("diagnosticsExportBenchmarkDone"));
  }, [config, runtimeKind, streamSnapshot.metrics, t]);

  const handleOpenEvalLab = useCallback(() => {
    stopSessionResources();
    setCameraPhase("idle");
    setDiagnosticsOpen(false);
    router.push("/words/eval");
  }, [router, stopSessionResources]);

  const serviceReady = Boolean(config?.ready && config.event_store_ready);
  const activeLabels = config?.labels ?? [];
  const visibleLatestPrediction =
    streamSnapshot.latestPrediction &&
    streamSnapshot.latestPrediction.event_id === dismissedEventId
      ? null
      : streamSnapshot.latestPrediction;
  const recognizedHistoryCount = events.filter((item) => item.decision === "RECOGNIZED").length;

  const MOBILE_TABS = [
    {
      key: "compose" as MobileTab,
      label: t("mobileTabs.compose"),
      icon: Layers,
      count: phraseWords.length,
    },
    {
      key: "history" as MobileTab,
      label: t("mobileTabs.history"),
      icon: Activity,
      count: recognizedHistoryCount,
    },
  ] as const;

  const renderHeaderActions = (spreadOnMobile = false) => (
    <div
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-2",
        spreadOnMobile && "w-full justify-between sm:w-auto sm:justify-end",
      )}
    >
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setVocabModalOpen(true)}
        className="min-h-10 rounded-full sm:min-h-9"
      >
        <Grid2X2 className="size-4" aria-hidden="true" />
        {t("activeVocabButton", { count: activeLabels.length || 40 })}
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => setDiagnosticsOpen(true)}
        className="min-h-10 rounded-full sm:min-h-9"
      >
        <span
          aria-hidden="true"
          className={cn(
            "size-2 rounded-full",
            configError
              ? "bg-[var(--color-error)]"
              : serviceReady
                ? "bg-emerald-500"
                : "bg-cohere-muted",
          )}
        />
        <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        {t("diagnosticsButton")}
      </Button>
    </div>
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-cohere-canvas text-cohere-ink selection:bg-cohere-coral-soft selection:text-cohere-primary">
      {/* Compact toolbar when embedded inside /recognize?mode=words; editorial header when standalone */}
      {embedded ? (
        <>
          <h1 className="sr-only">{t("title")}</h1>
          <div className="flex shrink-0 items-center justify-end border-b border-cohere-hairline bg-cohere-canvas px-3 py-1.5 sm:px-4 md:px-5 lg:px-6">
            {renderHeaderActions(true)}
          </div>
        </>
      ) : (
        <header className="flex shrink-0 flex-wrap items-end justify-between gap-3 border-b border-cohere-hairline bg-cohere-canvas px-4 py-3 sm:px-6 sm:py-4 lg:px-8">
          <div className="min-w-0 max-w-2xl space-y-0.5">
            <h1 className="font-display text-xl leading-tight tracking-[-0.02em] text-cohere-ink sm:text-2xl lg:text-3xl">
              {t("title")}
            </h1>
            <p className="text-xs leading-relaxed text-cohere-body-muted sm:text-sm">
              {t("subtitle")}
            </p>
          </div>
          {renderHeaderActions(false)}
        </header>
      )}

      {/* System readiness banners (only when degraded) */}
      {(configError || (!configLoading && !configError && config && !serviceReady)) && (
        <div className="shrink-0 space-y-2 border-b border-cohere-hairline bg-cohere-canvas px-3 py-2.5 sm:px-4 md:px-5 lg:px-6">
          {configError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--color-error)]/40 bg-cohere-canvas px-4 py-2.5"
            >
              <div className="flex items-center gap-2.5 text-sm text-cohere-ink">
                <ShieldAlert
                  className="size-4 shrink-0 text-[var(--color-error)]"
                  aria-hidden="true"
                />
                <span>{t("configErrorTitle")}</span>
              </div>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={configLoading}
                onClick={() => void loadConfig()}
              >
                <RefreshCw
                  className={cn("size-3.5", configLoading && "animate-spin")}
                  aria-hidden="true"
                />
                {t("reloadConfig")}
              </Button>
            </div>
          )}

          {!configLoading && !configError && config && !serviceReady && (
            <div
              role="status"
              className="rounded-[12px] border border-cohere-hairline bg-cohere-stone/60 px-4 py-3"
            >
              <h2 className="text-sm font-medium text-cohere-ink">{t("modelNotReadyTitle")}</h2>
              <p className="mt-0.5 text-xs leading-relaxed text-cohere-body-muted">
                {t("modelNotReadyBody")}
              </p>
            </div>
          )}
        </div>
      )}

      {/* 3-Tier Mobile-First -> iPad (md:) -> Desktop (lg:) Studio Split Workspace */}
      <div
        className="flex min-h-0 flex-1 flex-col overflow-y-auto md:flex-row md:divide-x md:divide-cohere-hairline md:overflow-hidden"
        style={{ paddingBottom: "var(--workspace-mobile-nav-offset, 0px)" }}
      >
        {/* LEFT PANE: Camera Console Stage */}
        <section className="relative flex shrink-0 flex-col bg-cohere-stone p-2.5 sm:p-4 md:min-h-0 md:w-1/2 md:overflow-y-auto md:p-4 lg:w-auto lg:flex-[1.32] lg:p-6">
          <div className="mx-auto w-full max-w-[780px] space-y-2 sm:space-y-3">
            <WordCameraConsole
              ref={cameraRef}
              phase={cameraPhase}
              segmenterState={streamSnapshot.segmenterState}
              isPredicting={streamSnapshot.isPredicting}
              hasPendingSegment={streamSnapshot.hasPendingSegment}
              activeSegmentFrames={streamSnapshot.activeSegmentFrames}
              isMirrored={isMirrored}
              hasMultipleCameras={hasMultipleCameras}
              serviceReady={serviceReady}
              showLandmarks={showLandmarks}
              showScanline={showScanline}
              liveCaption={liveCaption}
              justRecognized={justRecognized}
              quietProgress={streamSnapshot.quietProgress}
              isHoldingQuiet={streamSnapshot.isHoldingQuiet}
              onStartCamera={() => void startCameraSession({ facingMode })}
              onStopCamera={stopCameraSession}
              onToggleMirror={toggleMirrored}
              onFlipCamera={handleFlipCamera}
            />

            <p className="px-1 text-[11px] leading-relaxed text-cohere-body-muted sm:text-xs">
              {t("positionGuide")}
            </p>
          </div>
        </section>

        {/* RIGHT PANE: Hero Word First (Always Visible!) -> Phrase Builder -> History */}
        <section className="flex shrink-0 flex-col bg-cohere-canvas md:min-h-0 md:w-1/2 md:overflow-y-auto lg:w-auto lg:flex-1 lg:overflow-y-auto">
          {/* Block 1 (TOP & ALWAYS VISIBLE across Mobile, iPad, Desktop): Hero Word Readout */}
          <div className="shrink-0 border-b border-cohere-hairline p-3 sm:p-4 lg:p-5 xl:p-6">
            <WordDecisionPanel
              cameraActive={cameraPhase === "active"}
              segmenterState={streamSnapshot.segmenterState}
              isPredicting={streamSnapshot.isPredicting}
              latestPrediction={visibleLatestPrediction}
              lastDroppedSegment={streamSnapshot.lastDroppedSegment}
              failedAttempt={streamSnapshot.failedAttempt}
              textScale={prefs.textScale}
              activeSegmentFrames={streamSnapshot.activeSegmentFrames}
              quietProgress={streamSnapshot.quietProgress}
              isHoldingQuiet={streamSnapshot.isHoldingQuiet}
              onRetryFailed={() => controllerRef.current?.retryLastFailed()}
              onDismissFailed={() => controllerRef.current?.dismissFailedAttempt()}
              onReloadConfig={() => void loadConfig()}
              onContribute={handleContributeHandoff}
              onReplaceLastWord={handleReplaceLastWord}
              onAcceptCandidate={handleAcceptCandidate}
              onDismissPrediction={handleDismissPrediction}
            />
          </div>

          {/* Mobile & iPad 2-Tab Bar (Secondary panels below Hero Word; hidden on Desktop) */}
          <div
            role="tablist"
            aria-label={t("title")}
            className="sticky top-0 z-10 flex shrink-0 border-b border-cohere-hairline bg-cohere-canvas lg:hidden"
          >
            {MOBILE_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`words-tab-${tab.key}`}
                aria-selected={mobileTab === tab.key}
                aria-controls={`words-panel-${tab.key}`}
                onClick={() => setMobileTab(tab.key)}
                className={cn(
                  "flex min-h-11 flex-1 items-center justify-center gap-1.5 py-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cohere-focus",
                  mobileTab === tab.key
                    ? "border-b-2 border-cohere-ink text-cohere-ink"
                    : "text-cohere-slate hover:text-cohere-ink",
                )}
              >
                <tab.icon className="size-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span className="rounded-full bg-cohere-stone px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-cohere-ink">
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Block 2 (MIDDLE on Desktop, Tab 1 on Mobile/iPad): Phrase Builder */}
          <div
            id="words-panel-compose"
            className={cn(
              "shrink-0 p-3 sm:p-4 lg:border-b lg:border-cohere-hairline lg:bg-cohere-stone/35 lg:p-5 xl:p-6",
              mobileTab !== "compose" && "hidden lg:block",
            )}
          >
            <WordPhraseBar
              variant="panel"
              words={phraseWords}
              isSpeaking={isSpeaking}
              isTtsError={isTtsError}
              textScale={prefs.textScale}
              onRemoveAt={handleRemoveWordAt}
              onDeleteLast={() => setPhraseWords((prev) => prev.slice(0, -1))}
              onClearAll={() => setPhraseWords([])}
              onSpeak={handleSpeak}
              onStopSpeaking={resetTtsState}
            />
          </div>

          {/* Block 3 (BOTTOM on Desktop, Tab 2 on Mobile/iPad): Session History */}
          <div
            id="words-panel-history"
            className={cn(
              "min-h-[240px] flex-1 flex-col lg:min-h-[220px]",
              mobileTab === "history" ? "flex" : "hidden lg:flex",
            )}
          >
            <WordHistoryList
              variant="panel"
              events={events}
              loading={eventsLoading}
              error={eventsError}
              hasMore={nextOffset !== null}
              onRefresh={() => void loadEvents(0, false)}
              onLoadMore={() => {
                if (nextOffset !== null) {
                  void loadEvents(nextOffset, true);
                }
              }}
              onContributeEvent={(event) =>
                handleContributeHandoff({
                  eventId: event.event_id,
                  word: event.label ?? event.top_k[0]?.label,
                })
              }
              onAddWord={handleAddWordFromHistory}
            />
          </div>
        </section>
      </div>

      {/* Active 40-Word Vocabulary Modal (shortcut to /practice?mode=words&target=...) */}
      <WordVocabularyModal
        open={vocabModalOpen}
        onOpenChange={setVocabModalOpen}
        labels={activeLabels}
        onPracticeWord={handlePracticeWordShortcut}
        onContributeMissing={() => handleContributeHandoff({})}
      />

      {/* Dark Slide-Over Technical Diagnostics Drawer */}
      <WordDiagnosticsDrawer
        open={diagnosticsOpen}
        onOpenChange={setDiagnosticsOpen}
        config={config}
        runtimeKind={runtimeKind}
        cameraActive={cameraPhase === "active"}
        snapshot={streamSnapshot}
        latestPrediction={streamSnapshot.latestPrediction}
        delegatePreference={delegatePreference}
        onChangeDelegatePreference={handleChangeDelegatePreference}
        showLandmarks={showLandmarks}
        onToggleLandmarks={setShowLandmarks}
        showScanline={showScanline}
        onToggleScanline={setShowScanline}
        onExportBenchmark={handleExportBenchmark}
        onOpenEvalLab={handleOpenEvalLab}
      />
    </div>
  );
}
