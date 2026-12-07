"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Layers, Terminal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  WebcamCapture,
  PredictionDisplay,
  PredictionBadge,
  SentenceBuilder,
  type WebcamCaptureHandle,
  type CameraState,
  type TranscriptEntry,
} from "@/components/features/translation";
import { useAccessibilityPrefs } from "@/hooks/useAccessibilityPrefs";
import {
  classifyCameraError,
  useCameraStream,
  type CameraFacing,
} from "@/hooks/useCameraStream";
import { useSpeechSynthesis } from "@/hooks/useSpeechSynthesis";
import { disposeBrowserYolo } from "@/lib/browserYoloRuntime";
import { predictFromVideoFrame, type TranslateDetection } from "@/lib/translateApi";
import {
  createLetterAccumulatorState,
  reduceLetterAccumulator,
  type LetterAccumulatorConfig,
} from "@/lib/translateState";
import { appendHistoryEntry, type AlphabetLetter } from "@/lib/userData";
import PracticeGuide from "@/components/features/translation/PracticeGuide";
import { getLocaleConfig, type Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";

const MODEL_INIT_MS = 2400;
const IS_MOBILE = typeof navigator !== "undefined" && /Android|iPhone|iPad/i.test(navigator.userAgent);
const DETECTION_INTERVAL = IS_MOBILE ? 300 : 200;
const VOTE_BUFFER_SIZE = 3;
const WEIGHTED_VOTE_THRESHOLD = 0.67;
const FAST_COMMIT_THRESHOLD = 0.92;
const RELEASE_FRAME_COUNT = 3;
const TRANSLATION_LANGUAGE = "BISINDO" as const;

const LETTER_ACCUMULATOR_CONFIG: LetterAccumulatorConfig = {
  voteBufferSize: VOTE_BUFFER_SIZE,
  weightedVoteThreshold: WEIGHTED_VOTE_THRESHOLD,
  fastCommitThreshold: FAST_COMMIT_THRESHOLD,
  releaseFrameCount: RELEASE_FRAME_COUNT,
};

type MobileTab = "hasil" | "kalimat" | "riwayat";
type TranslateTestApi = {
  showMockDetection: (letter?: string, confidence?: number) => void;
  setMockSentence: (sentence: string) => void;
  setCameraState: (state: CameraState) => void;
  setApiError: (value: boolean) => void;
};
type TranslateTestWindow = Window & {
  __SIGNIFY_E2E__?: boolean;
  __SIGNIFY_TRANSLATE_TEST_API__?: TranslateTestApi;
};

function uid() {
  return crypto.randomUUID();
}

interface TranslatePageContentProps {
  embedded?: boolean;
}

export default function TranslatePageContent({
  embedded = false,
}: TranslatePageContentProps = {}) {
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const t = useTranslations("workspace.translate");
  const prefs = useAccessibilityPrefs();
  const {
    selectedDeviceId,
    facingMode,
    isMirrored,
    openStream,
    stopStream,
    nextFacingMode,
  } = useCameraStream();
  const { isSpeaking, isTtsError, speak, resetTtsState } = useSpeechSynthesis({
    lang: localeConfig.ttsLang,
    rate: prefs.ttsSpeed,
    volume: prefs.ttsVolume,
  });

  const [appState, setAppState] = useState<CameraState>("idle");
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [tokens, setTokens] = useState<string[]>([]);
  const [currentLetter, setCurrentLetter] = useState<string | null>(null);
  const [currentConfidence, setCurrentConfidence] = useState<number | null>(null);
  const [apiError, setApiError] = useState(false);
  const [detections, setDetections] = useState<TranslateDetection[]>([]);
  const [mobileTab, setMobileTab] = useState<MobileTab>("hasil");

  const webcamRef = useRef<WebcamCaptureHandle>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isBusy = useRef(false);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const sessionStartedAtRef = useRef<string | null>(null);
  const letterAccumulatorRef = useRef(createLetterAccumulatorState());
  const prevDeviceIdRef = useRef(selectedDeviceId);

  const commitLetter = useCallback(
    (letter: string, confidence: number) => {
      const committedEntry: TranscriptEntry = {
        id: uid(),
        text: letter,
        confidence,
        timestamp: new Date(),
        language: TRANSLATION_LANGUAGE,
      };

      setTokens((prev) => [...prev, letter]);
      setTranscript((prev) => [...prev.slice(-49), committedEntry]);

      const sessionId = sessionIdRef.current ?? crypto.randomUUID();
      const startedAt =
        sessionStartedAtRef.current ?? committedEntry.timestamp.toISOString();
      sessionIdRef.current = sessionId;
      sessionStartedAtRef.current = startedAt;

      void appendHistoryEntry({
        id: committedEntry.id,
        sessionId,
        letter: committedEntry.text as AlphabetLetter,
        confidence: committedEntry.confidence,
        committedAt: committedEntry.timestamp.toISOString(),
        startedAt,
        language: TRANSLATION_LANGUAGE,
        commitMethod:
          confidence >= FAST_COMMIT_THRESHOLD ? "fast_commit" : "weighted_vote",
      }).catch(() => {
        toast.error(t("syncError"), {
          id: "translation-sync-error",
        });
      });
    },
    [t],
  );

  useEffect(() => {
    captureCanvasRef.current = document.createElement("canvas");
    return () => {
      captureCanvasRef.current = null;
    };
  }, []);

  useEffect(() => {
    const targetWindow = window as TranslateTestWindow;
    if (!targetWindow.__SIGNIFY_E2E__) return;

    targetWindow.__SIGNIFY_TRANSLATE_TEST_API__ = {
      showMockDetection(letter = "A", confidence = 0.96) {
        setAppState("detecting");
        setApiError(false);
        setCurrentLetter(letter);
        setCurrentConfidence(confidence);
        setDetections([
          {
            class: letter,
            confidence,
            box: { x1: 112, y1: 96, x2: 452, y2: 520 },
          },
        ]);
        setTranscript([
          {
            id: uid(),
            text: letter,
            confidence,
            timestamp: new Date(),
            language: TRANSLATION_LANGUAGE,
          },
        ]);
        setTokens([letter]);
      },
      setMockSentence(sentence: string) {
        setTokens([...sentence]);
      },
      setCameraState(state: CameraState) {
        setAppState(state);
      },
      setApiError(value: boolean) {
        setApiError(value);
      },
    };

    return () => {
      delete targetWindow.__SIGNIFY_TRANSLATE_TEST_API__;
    };
  }, []);

  const stopCameraStream = useCallback(() => {
    stopStream(webcamRef.current?.videoElement);
  }, [stopStream]);

  useEffect(() => {
    return () => {
      stopCameraStream();
      if (timerRef.current) clearInterval(timerRef.current);
      if (embedded) {
        disposeBrowserYolo();
      }
    };
  }, [embedded, stopCameraStream]);

  const wasDetectingRef = useRef(false);
  const resumeAfterVisibilityRef = useRef(false);
  useEffect(() => {
    function handleVisibility() {
      if (document.hidden && appState === "detecting") {
        wasDetectingRef.current = true;
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
      } else if (!document.hidden && wasDetectingRef.current) {
        wasDetectingRef.current = false;
        resumeAfterVisibilityRef.current = true;
        setAppState("ready");
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [appState]);

  const startCamera = useCallback(
    async (options: { facingMode?: CameraFacing; deviceId?: string } = {}) => {
      setAppState("requesting");
      setApiError(false);
      stopCameraStream();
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
        setTimeout(() => setAppState("ready"), MODEL_INIT_MS);
      } catch (err: unknown) {
        setAppState(classifyCameraError(err));
      }
    },
    [facingMode, openStream, stopCameraStream],
  );

  const handleReset = useCallback(() => {
    stopCameraStream();
    if (timerRef.current) clearInterval(timerRef.current);
    isBusy.current = false;
    setAppState("idle");
    setTranscript([]);
    setTokens([]);
    setCurrentLetter(null);
    setCurrentConfidence(null);
    resetTtsState();
    setApiError(false);
    setDetections([]);
    letterAccumulatorRef.current = createLetterAccumulatorState();
    sessionIdRef.current = null;
    sessionStartedAtRef.current = null;
  }, [resetTtsState, stopCameraStream]);

  const startDetection = useCallback(
    (force = false) => {
      if (!force && appState !== "ready") return;
      if (timerRef.current) clearInterval(timerRef.current);
      setAppState("detecting");
      setApiError(false);
      sessionIdRef.current = crypto.randomUUID();
      sessionStartedAtRef.current = new Date().toISOString();
      letterAccumulatorRef.current = createLetterAccumulatorState();

      timerRef.current = setInterval(async () => {
        if (isBusy.current) return;
        const video = webcamRef.current?.videoElement;
        const canvas = captureCanvasRef.current;
        if (!video || !canvas) return;
        if (video.readyState < 2) return;

        isBusy.current = true;
        try {
          const yoloResult = await predictFromVideoFrame(video, canvas);

          if (yoloResult === null) {
            setApiError(true);
            setDetections([]);
            return;
          }

          setApiError(false);
          const nextDetections = yoloResult.detections ?? [];
          setDetections(nextDetections);

          if (nextDetections.length === 0) {
            setCurrentLetter(null);
            setCurrentConfidence(null);
            const nextAccumulator = reduceLetterAccumulator(
              letterAccumulatorRef.current,
              { letter: null, confidence: null },
              LETTER_ACCUMULATOR_CONFIG,
            );
            letterAccumulatorRef.current = nextAccumulator.state;
            return;
          }

          const topDetection = nextDetections.reduce((best, current) =>
            current.confidence > best.confidence ? current : best,
          );

          const predictedLetter = topDetection.class;
          const predictedConfidence = topDetection.confidence;

          setCurrentLetter(predictedLetter);
          setCurrentConfidence(predictedConfidence);

          const nextAccumulator = reduceLetterAccumulator(
            letterAccumulatorRef.current,
            { letter: predictedLetter, confidence: predictedConfidence },
            LETTER_ACCUMULATOR_CONFIG,
          );
          letterAccumulatorRef.current = nextAccumulator.state;
          if (nextAccumulator.commit) {
            commitLetter(
              nextAccumulator.commit.letter,
              nextAccumulator.commit.confidence,
            );
          }
        } finally {
          isBusy.current = false;
        }
      }, DETECTION_INTERVAL);
    },
    [appState, commitLetter],
  );

  useEffect(() => {
    if (appState !== "ready" || !resumeAfterVisibilityRef.current) return;
    resumeAfterVisibilityRef.current = false;
    const timeoutId = setTimeout(() => startDetection(true), 300);
    return () => clearTimeout(timeoutId);
  }, [appState, startDetection]);

  const stopDetection = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    isBusy.current = false;
    setDetections([]);
    setCurrentLetter(null);
    setCurrentConfidence(null);
    letterAccumulatorRef.current = createLetterAccumulatorState();
    sessionIdRef.current = null;
    sessionStartedAtRef.current = null;
    if (appState === "detecting") setAppState("ready");
  }, [appState]);

  useEffect(() => {
    if (prevDeviceIdRef.current === selectedDeviceId) return;
    prevDeviceIdRef.current = selectedDeviceId;
    if ((appState === "ready" || appState === "detecting") && selectedDeviceId) {
      stopDetection();
      void startCamera({ deviceId: selectedDeviceId });
    }
  }, [appState, selectedDeviceId, startCamera, stopDetection]);

  const flipCamera = useCallback(() => {
    const next = nextFacingMode();
    stopDetection();
    void startCamera({ facingMode: next, deviceId: "" });
  }, [nextFacingMode, stopDetection, startCamera]);

  const handleSpeak = useCallback(() => {
    speak(tokens.join(""));
  }, [speak, tokens]);

  const handleSpeakEntry = useCallback(
    (text: string) => {
      speak(text, { cancelPrevious: true });
    },
    [speak],
  );

  const isActive = appState === "detecting";

  const TABS = [
    { key: "hasil" as MobileTab, label: t("resultTab"), icon: Terminal },
    { key: "kalimat" as MobileTab, label: t("sentenceTab"), icon: Layers },
    { key: "riwayat" as MobileTab, label: t("historyTab"), icon: Activity },
  ] as const;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-cohere-canvas text-cohere-ink selection:bg-cohere-coral-soft selection:text-cohere-primary">
      <h1 className="sr-only">{t("pageTitle")}</h1>
      <div
        className="flex flex-1 flex-col overflow-y-auto lg:min-h-0 lg:flex-row lg:divide-x lg:divide-cohere-hairline lg:overflow-hidden"
        style={{ paddingBottom: "var(--workspace-mobile-nav-offset, 0px)" }}
      >
        {/* LEFT COLUMN: Kamera + Panduan */}
        <section className="relative flex shrink-0 flex-col bg-cohere-stone lg:min-h-0 lg:flex-[1.4] lg:overflow-hidden">
          <div className="flex flex-col p-2.5 sm:p-4 md:p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:p-6">
            <div className="mx-auto w-full max-w-[960px] space-y-2.5 sm:space-y-3 lg:max-w-[min(820px,calc(100vh_-_184px))]">
              {/* Webcam Container */}
              <div className="relative w-full overflow-hidden rounded-md border border-cohere-hairline bg-cohere-primary transition-colors duration-300 sm:rounded-lg lg:rounded-[22px]">
                <div className="aspect-square sm:aspect-[4/3] md:aspect-[16/10] lg:aspect-square">
                  <WebcamCapture
                    ref={webcamRef}
                    state={appState}
                    isMirrored={isMirrored}
                    detections={detections}
                    apiError={apiError}
                    hasMultipleCameras={true}
                    onRequestCamera={() => void startCamera()}
                    onStartDetection={startDetection}
                    onStopDetection={stopDetection}
                    onFlipCamera={flipCamera}
                    onReset={handleReset}
                  />
                </div>

                {/* Confidence Overlay */}
                {isActive && currentConfidence !== null && (
                  <div className="absolute right-3 top-3 z-[35] sm:right-4 sm:top-4 md:right-5 md:top-5">
                    <div className="min-w-[112px] rounded-sm border border-white/15 bg-cohere-primary/80 px-2.5 py-1.5 text-white backdrop-blur-sm sm:min-w-[128px] sm:px-3 sm:py-2">
                      <div className="mb-1.5 flex items-center justify-between gap-2 sm:mb-2">
                        <span className="text-[10px] text-white/80 sm:text-[11px]">
                          {t("confidenceShort")}
                        </span>
                        <span className="text-[11px] font-bold tabular-nums sm:text-xs">
                          {Math.round(currentConfidence * 100)}%
                        </span>
                      </div>
                      <div className="h-0.5 w-full overflow-hidden bg-white/15">
                        <div
                          className="h-full w-full origin-left bg-white transition-transform duration-300"
                          style={{ transform: `scaleX(${Math.max(0, Math.min(1, currentConfidence))})` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Practice Guide */}
          <div className="px-2.5 pb-3 sm:px-4 sm:pb-4 md:px-5 lg:px-6 lg:pb-6">
            <div className="mx-auto w-full max-w-[960px] border-t border-cohere-hairline pt-2.5 sm:pt-3 lg:max-w-[min(820px,calc(100vh_-_184px))]">
              <PracticeGuide />
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Hasil + Kalimat + Riwayat */}
        <section className="flex shrink-0 flex-col bg-cohere-canvas lg:min-h-0 lg:flex-1">
          {/* Mobile Tab Navigation */}
          <div
            role="tablist"
            aria-label={t("panelsLabel")}
            className="sticky top-0 z-20 flex shrink-0 border-b border-cohere-hairline bg-cohere-canvas lg:hidden"
          >
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                id={`translate-tab-${tab.key}`}
                aria-selected={mobileTab === tab.key}
                aria-controls={`translate-panel-${tab.key}`}
                onClick={() => setMobileTab(tab.key)}
                className={cn(
                  "flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cohere-focus sm:flex-row sm:gap-1.5 sm:py-3 sm:text-[11px]",
                  mobileTab === tab.key
                    ? "border-b-2 border-cohere-ink text-cohere-ink"
                    : "text-cohere-slate hover:text-cohere-body-muted",
                )}
              >
                <tab.icon className="size-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Single responsive panel tree: stacked on desktop, tabbed on mobile */}
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Hasil Saat Ini */}
            <div
              id="translate-panel-hasil"
              className={cn(
                "p-3 sm:p-4 md:p-5 lg:border-b lg:border-cohere-hairline lg:p-6",
                mobileTab !== "hasil" && "hidden lg:block",
              )}
            >
              <div className="flex min-h-[148px] flex-col items-center justify-center sm:min-h-[172px] lg:min-h-[132px]">
                <PredictionBadge
                  letter={currentLetter}
                  confidence={currentConfidence}
                  isDetecting={isActive}
                  hasHand={detections.length > 0}
                  textScale={prefs.textScale}
                />
              </div>
            </div>

            {/* Susun Kalimat */}
            <div
              id="translate-panel-kalimat"
              className={cn(
                "p-3 sm:p-4 md:p-5 lg:border-b lg:border-cohere-hairline lg:bg-cohere-stone/40 lg:p-6",
                mobileTab !== "kalimat" && "hidden lg:block",
              )}
            >
              <div className="mb-3 flex items-center gap-3 lg:mb-4">
                <Layers className="size-3.5 text-cohere-slate" aria-hidden="true" />
                <h2 className="text-mono-label text-[11px] text-cohere-slate">
                  {t("buildSentence")}
                </h2>
                <div className="h-px flex-1 bg-cohere-hairline" />
              </div>
              <SentenceBuilder
                tokens={tokens}
                isSpeaking={isSpeaking}
                onDeleteLast={() => setTokens((prev) => prev.slice(0, -1))}
                onClearAll={() => setTokens([])}
                onSpeak={handleSpeak}
                onAddSpace={() => setTokens((prev) => [...prev, " "])}
                isTtsError={isTtsError}
                textScale={prefs.textScale}
                variant="panel"
                className="rounded-md lg:rounded-none"
              />
            </div>

            {/* Riwayat */}
            <div
              id="translate-panel-riwayat"
              className={cn(
                "min-h-[240px] flex-1 flex-col lg:min-h-0",
                mobileTab === "riwayat" ? "flex" : "hidden lg:flex",
              )}
            >
              <div className="flex items-center justify-between gap-2 border-b border-cohere-hairline px-3 py-3 sm:px-4 md:px-5 lg:px-6 lg:py-4">
                <div className="flex items-center gap-3">
                  <Activity className="size-3.5 text-cohere-slate" aria-hidden="true" />
                  <h2 className="text-mono-label text-[11px] text-cohere-slate">
                    {t("historyTab")}
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={transcript.length === 0}
                  onClick={() => setTranscript([])}
                  className="min-h-9 rounded-sm px-2 text-[11px] font-medium text-cohere-slate transition-colors hover:text-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {t("clearHistory")}
                </button>
              </div>
              <div className="min-h-[220px] flex-1 overflow-y-auto overscroll-contain lg:min-h-0">
                <PredictionDisplay
                  transcript={transcript}
                  onSpeakEntry={handleSpeakEntry}
                />
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
