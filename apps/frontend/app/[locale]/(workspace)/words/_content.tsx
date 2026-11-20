"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Layers, RefreshCw, ShieldAlert, Terminal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import WordCameraConsole, {
  type LiveLandmarksOverlay,
  type WordCameraConsoleHandle,
  type WordCameraPhase,
} from "@/components/features/words/WordCameraConsole";
import WordDecisionPanel from "@/components/features/words/WordDecisionPanel";
import WordHistoryList from "@/components/features/words/WordHistoryList";
import WordPhraseBar from "@/components/features/words/WordPhraseBar";
import { Button } from "@/components/ui/Button";
import { useAccessibilityPrefs } from "@/hooks/useAccessibilityPrefs";
import { getLocaleConfig, type Locale } from "@/i18n/config";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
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

type MobileTab = "result" | "phrase" | "history";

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

export default function WordsPageContent() {
  const t = useTranslations("workspace.words");
  const navT = useTranslations("navigation.workspace");
  const contribT = useTranslations("workspace.contributions");
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const router = useRouter();
  const prefs = useAccessibilityPrefs();

  const [config, setConfig] = useState<WordConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState(false);

  const [events, setEvents] = useState<WordPredictionResponse[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsError, setEventsError] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(null);

  const [cameraPhase, setCameraPhase] = useState<WordCameraPhase>("idle");
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [isMirrored, setIsMirrored] = useState(true);
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [runtimeKind, setRuntimeKind] = useState<"worker" | "main" | null>(null);

  const [streamSnapshot, setStreamSnapshot] = useState<WordStreamSnapshot>(INITIAL_SNAPSHOT);
  const [liveLandmarks, setLiveLandmarks] = useState<LiveLandmarksOverlay | null>(null);
  const [phraseWords, setPhraseWords] = useState<string[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isTtsError, setIsTtsError] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("result");

  const cameraRef = useRef<WordCameraConsoleHandle>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const extractorRef = useRef<WordExtractorRuntime | null>(null);
  const controllerRef = useRef<WordStreamController | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const committedEventIdsRef = useRef(new Set<string>());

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
    }

    if (navigator.mediaDevices?.enumerateDevices) {
      void navigator.mediaDevices
        .enumerateDevices()
        .then((devices) => {
          if (!mountedRef.current) return;
          setHasMultipleCameras(
            devices.filter((device) => device.kind === "videoinput").length > 1,
          );
        })
        .catch(() => undefined);
    }

    return () => {
      mountedRef.current = false;
      controller.abort();
    };
  }, [contribT, loadConfig, loadEvents]);

  const stopSessionResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    controllerRef.current?.resetSession();
    controllerRef.current = null;

    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const video = cameraRef.current?.videoElement;
    if (video) {
      video.srcObject = null;
    }

    extractorRef.current?.close();
    extractorRef.current = null;
    setRuntimeKind(null);
    setLiveLandmarks(null);
  }, []);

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
            const latest = controller.getRingBufferFrames().at(-1);
            if (latest) {
              setLiveLandmarks({ landmarks: latest.landmarks, mask: latest.mask });
            }
          })
          .catch(() => undefined);
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, []);

  const handlePrediction = useCallback((prediction: WordPredictionResponse) => {
    if (!mountedRef.current) return;
    if (
      prediction.decision === "RECOGNIZED" &&
      prediction.label &&
      !committedEventIdsRef.current.has(prediction.event_id)
    ) {
      committedEventIdsRef.current.add(prediction.event_id);
      setPhraseWords((prev) => [...prev, prediction.label!]);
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
  }, []);

  const startCameraSession = useCallback(
    async (targetFacing: "user" | "environment" = facingMode) => {
      if (!config?.ready) return;
      stopSessionResources();
      setCameraPhase("requesting");
      setStreamSnapshot(INITIAL_SNAPSHOT);

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: targetFacing,
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        const name = (error as { name?: string })?.name;
        setCameraPhase(
          name === "NotAllowedError" || name === "PermissionDeniedError"
            ? "error-permission"
            : "error-device",
        );
        return;
      }

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      const video = cameraRef.current?.videoElement;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }

      setCameraPhase("loading-extractor");
      try {
        const extractor = await createWordExtractorRuntime({ delegate: "CPU" });
        if (!mountedRef.current || streamRef.current !== stream) {
          extractor.close();
          return;
        }
        extractorRef.current = extractor;
        setRuntimeKind(extractor.kind);

        const controller = new WordStreamController({
          config,
          extractor,
          onStateChange: (snapshot) => {
            if (mountedRef.current) {
              setStreamSnapshot(snapshot);
            }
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
    [config, facingMode, handlePrediction, startLoop, stopSessionResources],
  );

  const stopCameraSession = useCallback(() => {
    stopSessionResources();
    setCameraPhase("idle");
    setStreamSnapshot(INITIAL_SNAPSHOT);
  }, [stopSessionResources]);

  const handleFlipCamera = useCallback(() => {
    const nextFacing = facingMode === "user" ? "environment" : "user";
    setFacingMode(nextFacing);
    setIsMirrored(nextFacing === "user");
    if (cameraPhase === "active") {
      void startCameraSession(nextFacing);
    }
  }, [cameraPhase, facingMode, startCameraSession]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && controllerRef.current) {
        controllerRef.current.resetSession();
        setLiveLandmarks(null);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const handleSpeak = useCallback(() => {
    const sentence = phraseWords.join(" ");
    if (!sentence.trim() || isSpeaking) return;
    if (!("speechSynthesis" in window)) {
      setIsTtsError(true);
      return;
    }
    setIsTtsError(false);
    setIsSpeaking(true);
    const utterance = new SpeechSynthesisUtterance(sentence);
    utterance.lang = localeConfig.ttsLang;
    utterance.rate = prefs.ttsSpeed;
    utterance.volume = prefs.ttsVolume;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => {
      setIsSpeaking(false);
      setIsTtsError(true);
    };
    window.speechSynthesis.speak(utterance);
  }, [isSpeaking, localeConfig.ttsLang, phraseWords, prefs.ttsSpeed, prefs.ttsVolume]);

  const handleContributeHandoff = useCallback(
    ({ eventId, word }: { eventId?: string; word?: string }) => {
      // Stop camera, worker, and active prediction requests before navigating to Bunga's recorder.
      stopSessionResources();
      setCameraPhase("idle");

      const params = new URLSearchParams({ returnTo: "/words" });
      if (eventId) {
        params.set("recognition_event_id", eventId);
      }
      if (word?.trim()) {
        params.set("word", word.trim());
      }
      router.push(`/contributions/new?${params.toString()}`);
    },
    [router, stopSessionResources],
  );

  const serviceReady = Boolean(config?.ready && config.event_store_ready);
  const TABS = [
    { key: "result" as MobileTab, label: t("mobileTabs.result"), icon: Terminal },
    { key: "phrase" as MobileTab, label: t("mobileTabs.phrase"), icon: Layers },
    { key: "history" as MobileTab, label: t("mobileTabs.history"), icon: Activity },
  ] as const;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-cohere-canvas text-cohere-ink selection:bg-cohere-coral-soft selection:text-cohere-primary">
      <main
        className="flex flex-1 flex-col overflow-y-auto lg:min-h-0 lg:flex-row lg:divide-x lg:divide-cohere-hairline lg:overflow-hidden"
        style={{ paddingBottom: "var(--workspace-mobile-nav-offset, 0px)" }}
      >
        {/* LEFT STAGE: Warm Stone framing Dark Media-Lift Camera Console */}
        <section className="relative flex shrink-0 flex-col bg-cohere-stone lg:min-h-0 lg:flex-[1.35] lg:overflow-y-auto">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-3 sm:p-5 lg:p-6">
            {/* Editorial top strip */}
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-cohere-hairline pb-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-2xl leading-tight tracking-[-0.02em] text-cohere-ink sm:text-3xl">
                    {t("title")}
                  </h1>
                  {config && (
                    <span className="rounded-full bg-cohere-primary px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.03em] text-[#ff8a70]">
                      {t(
                        config.release_stage === "validated"
                          ? "policyValidated"
                          : "policyExperimental",
                      )}
                    </span>
                  )}
                </div>
                <p className="text-xs text-cohere-body-muted sm:text-sm">{t("subtitle")}</p>
              </div>

              <Button variant="outline" size="xs" asChild>
                <Link href="/translate">{navT("translate")}</Link>
              </Button>
            </header>

            {configError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[var(--color-error)]/40 bg-cohere-canvas p-4"
              >
                <div className="flex items-center gap-2.5 text-sm text-cohere-ink">
                  <ShieldAlert className="size-4 shrink-0 text-[var(--color-error)]" />
                  <span>{t("configErrorTitle")}</span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={configLoading}
                  onClick={() => void loadConfig()}
                >
                  <RefreshCw className={cn("size-3.5", configLoading && "animate-spin")} />
                  {t("reloadConfig")}
                </Button>
              </div>
            )}

            {!configLoading && !configError && config && !serviceReady && (
              <div
                role="status"
                className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-4"
              >
                <h2 className="text-sm font-medium text-cohere-ink">{t("modelNotReadyTitle")}</h2>
                <p className="mt-1 text-xs leading-relaxed text-cohere-body-muted">
                  {t("modelNotReadyBody")}
                </p>
              </div>
            )}

            <WordCameraConsole
              ref={cameraRef}
              phase={cameraPhase}
              segmenterState={streamSnapshot.segmenterState}
              isPredicting={streamSnapshot.isPredicting}
              hasPendingSegment={streamSnapshot.hasPendingSegment}
              activeSegmentFrames={streamSnapshot.activeSegmentFrames}
              droppedWhileExtracting={streamSnapshot.metrics.droppedWhileExtracting}
              runtimeKind={runtimeKind}
              isMirrored={isMirrored}
              hasMultipleCameras={hasMultipleCameras}
              serviceReady={serviceReady}
              liveLandmarks={liveLandmarks}
              onStartCamera={() => void startCameraSession(facingMode)}
              onStopCamera={stopCameraSession}
              onToggleMirror={() => setIsMirrored((prev) => !prev)}
              onFlipCamera={handleFlipCamera}
            />

            {/* Compact guidance strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-cohere-body-muted">
              <span>{t("positionGuide")}</span>
              <span className="font-mono text-[11px]">{t("mirrorNote")}</span>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Decision Console + Phrase Builder + Durable History */}
        <section className="flex shrink-0 flex-col bg-cohere-canvas lg:min-h-0 lg:flex-1">
          {/* Mobile Tab Bar */}
          <div className="sticky top-0 z-20 flex shrink-0 border-b border-cohere-hairline bg-cohere-canvas lg:hidden">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setMobileTab(tab.key)}
                aria-current={mobileTab === tab.key ? "page" : undefined}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 py-3 text-xs font-medium transition-colors",
                  mobileTab === tab.key
                    ? "border-b-2 border-cohere-ink text-cohere-ink"
                    : "text-cohere-body-muted hover:text-cohere-ink",
                )}
              >
                <tab.icon className="size-3.5" />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Desktop Layout: All 3 bands stacked */}
          <div className="hidden min-h-0 flex-1 flex-col lg:flex">
            <div className="p-5 lg:p-6">
              <WordDecisionPanel
                cameraActive={cameraPhase === "active"}
                segmenterState={streamSnapshot.segmenterState}
                isPredicting={streamSnapshot.isPredicting}
                latestPrediction={streamSnapshot.latestPrediction}
                lastDroppedSegment={streamSnapshot.lastDroppedSegment}
                failedAttempt={streamSnapshot.failedAttempt}
                onRetryFailed={() => controllerRef.current?.retryLastFailed()}
                onDismissFailed={() => controllerRef.current?.dismissFailedAttempt()}
                onReloadConfig={() => void loadConfig()}
                onContribute={handleContributeHandoff}
              />
            </div>

            <WordPhraseBar
              words={phraseWords}
              isSpeaking={isSpeaking}
              isTtsError={isTtsError}
              textScale={prefs.textScale}
              onDeleteLast={() => setPhraseWords((prev) => prev.slice(0, -1))}
              onClearAll={() => setPhraseWords([])}
              onSpeak={handleSpeak}
            />

            <WordHistoryList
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
            />
          </div>

          {/* Mobile Layout: Tabbed content */}
          <div className="lg:hidden">
            {mobileTab === "result" && (
              <div className="p-3 sm:p-4">
                <WordDecisionPanel
                  cameraActive={cameraPhase === "active"}
                  segmenterState={streamSnapshot.segmenterState}
                  isPredicting={streamSnapshot.isPredicting}
                  latestPrediction={streamSnapshot.latestPrediction}
                  lastDroppedSegment={streamSnapshot.lastDroppedSegment}
                  failedAttempt={streamSnapshot.failedAttempt}
                  onRetryFailed={() => controllerRef.current?.retryLastFailed()}
                  onDismissFailed={() => controllerRef.current?.dismissFailedAttempt()}
                  onReloadConfig={() => void loadConfig()}
                  onContribute={handleContributeHandoff}
                />
              </div>
            )}

            {mobileTab === "phrase" && (
              <WordPhraseBar
                words={phraseWords}
                isSpeaking={isSpeaking}
                isTtsError={isTtsError}
                textScale={prefs.textScale}
                onDeleteLast={() => setPhraseWords((prev) => prev.slice(0, -1))}
                onClearAll={() => setPhraseWords([])}
                onSpeak={handleSpeak}
              />
            )}

            {mobileTab === "history" && (
              <div className="min-h-[280px]">
                <WordHistoryList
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
                />
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
