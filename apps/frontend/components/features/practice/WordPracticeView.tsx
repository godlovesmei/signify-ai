"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  HelpCircle,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import {
  StatusBadge,
  TrailIndicator,
} from "@/components/features/practice/AmbientStatusStrip";
import { StatsDrawer } from "@/components/features/practice/StatsDrawer";
import { SuccessOverlay } from "@/components/features/practice/SuccessOverlay";
import WordCameraConsole, {
  type WordCameraConsoleHandle,
  type WordCameraPhase,
  type WordLiveCaption,
} from "@/components/features/words/WordCameraConsole";
import WordReferenceVideo from "@/components/features/words/WordReferenceVideo";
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
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { parseDelegatePreference } from "@/lib/words/extractorConfig";
import {
  wordApi,
  type WordConfigResponse,
  type WordPredictionResponse,
} from "@/lib/words/wordApi";
import {
  BISINDO_WORD_LABELS,
  DEFAULT_WORD_MODEL_VERSION,
  WORD_CATEGORY_ORDER,
  categorizeBisindoWord,
  resolveWordLabel,
  type WordCategoryKey,
} from "@/lib/words/wordCatalog";
import {
  createWordExtractorRuntime,
  type WordExtractorRuntime,
} from "@/lib/words/wordExtractorRuntime";
import {
  applyWordPracticeAttempt,
  createDefaultWordPracticeStats,
  getWordPracticeStats,
  pickAdaptiveWord,
  recordWordPracticeAttempt,
  resetWordPracticeStats,
  type WordPracticeOutcome,
  type WordPracticeSource,
  type WordPracticeStats,
} from "@/lib/words/wordPracticeData";
import {
  WordStreamController,
  type WordStreamSnapshot,
} from "@/lib/words/wordStreamController";

const SUCCESS_PAUSE_MS = 1100;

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

type WordPracticeFeedback =
  | { kind: "idle" }
  | { kind: "matched"; word: string }
  | { kind: "mismatched"; predicted: string; confidence: number; target: string }
  | { kind: "unrecognized"; target: string; hintConfidence?: number }
  | { kind: "invalid" };

export interface WordPracticeViewProps {
  initialTarget?: string | null;
  practiceSource?: WordPracticeSource;
}

export default function WordPracticeView({
  initialTarget = null,
  practiceSource = "practice_page",
}: WordPracticeViewProps = {}) {
  const t = useTranslations("workspace.practice");
  const wordsT = useTranslations("workspace.words");
  const commonT = useTranslations("common");

  const resolvedInitialTarget = resolveWordLabel(
    initialTarget,
    BISINDO_WORD_LABELS,
  );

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

  // Model config
  const [config, setConfig] = useState<WordConfigResponse | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configError, setConfigError] = useState(false);

  // Camera & stream
  const [cameraPhase, setCameraPhase] = useState<WordCameraPhase>("idle");
  const [streamSnapshot, setStreamSnapshot] =
    useState<WordStreamSnapshot>(INITIAL_SNAPSHOT);
  const [liveCaption, setLiveCaption] = useState<WordLiveCaption | null>(null);
  const [showLandmarks, setShowLandmarks] = useState(true);

  // Practice state
  const [selectedCategory, setSelectedCategory] =
    useState<WordCategoryKey>("all");
  const [stats, setStats] = useState<WordPracticeStats>(() =>
    createDefaultWordPracticeStats(BISINDO_WORD_LABELS),
  );
  const [isStatsLoading, setIsStatsLoading] = useState(true);
  const [statsLoadError, setStatsLoadError] = useState(false);
  const [target, setTarget] = useState<string>(
    () => resolvedInitialTarget ?? BISINDO_WORD_LABELS[0],
  );
  const [trail, setTrail] = useState<string[]>(() => [
    resolvedInitialTarget ?? BISINDO_WORD_LABELS[0],
  ]);
  const [isSuccessFlash, setSuccessFlash] = useState(false);
  const [feedback, setFeedback] = useState<WordPracticeFeedback>({
    kind: "idle",
  });
  const [statsOpen, setStatsOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const cameraRef = useRef<WordCameraConsoleHandle>(null);
  const extractorRef = useRef<WordExtractorRuntime | null>(null);
  const controllerRef = useRef<WordStreamController | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const isSucceedingRef = useRef(false);
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const captionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const targetRef = useRef(target);
  const statsRef = useRef(stats);
  const statsRevisionRef = useRef(0);
  const initialTargetAppliedRef = useRef(Boolean(resolvedInitialTarget));
  const prevDeviceIdRef = useRef(selectedDeviceId);
  const sourceRef = useRef<WordPracticeSource>(practiceSource);
  const modelVersionRef = useRef<string>(DEFAULT_WORD_MODEL_VERSION);

  const activeLabels = useMemo(
    () =>
      config?.labels && config.labels.length > 0
        ? config.labels
        : [...BISINDO_WORD_LABELS],
    [config?.labels],
  );

  const categoryPool = useMemo(() => {
    if (selectedCategory === "all") return activeLabels;
    const filtered = activeLabels.filter(
      (label) => categorizeBisindoWord(label) === selectedCategory,
    );
    return filtered.length > 0 ? filtered : activeLabels;
  }, [activeLabels, selectedCategory]);

  const categoryPoolRef = useRef(categoryPool);
  const activeLabelsRef = useRef(activeLabels);

  useEffect(() => {
    targetRef.current = target;
  }, [target]);

  useEffect(() => {
    statsRef.current = stats;
  }, [stats]);

  useEffect(() => {
    categoryPoolRef.current = categoryPool;
  }, [categoryPool]);

  useEffect(() => {
    activeLabelsRef.current = activeLabels;
  }, [activeLabels]);

  useEffect(() => {
    modelVersionRef.current =
      config?.model_version || DEFAULT_WORD_MODEL_VERSION;
  }, [config?.model_version]);

  const setTargetWithTrail = useCallback((nextWord: string) => {
    setTarget(nextWord);
    targetRef.current = nextWord;
    setTrail((prev) => {
      if (prev[prev.length - 1] === nextWord) return prev;
      return [...prev, nextWord].slice(-3);
    });
  }, []);

  const showTransientCaption = useCallback(
    (caption: WordLiveCaption, durationMs = 2200) => {
      if (captionTimerRef.current) clearTimeout(captionTimerRef.current);
      setLiveCaption(caption);
      captionTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setLiveCaption(null);
        }
      }, durationMs);
    },
    [],
  );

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

  const loadWordStats = useCallback(
    async ({ notify = false }: { notify?: boolean } = {}) => {
      setIsStatsLoading(true);
      setStatsLoadError(false);
      const revision = statsRevisionRef.current;
      try {
        const remote = await getWordPracticeStats({
          modelVersion: modelVersionRef.current,
          labels: activeLabelsRef.current,
        });
        if (!mountedRef.current || revision !== statsRevisionRef.current) {
          return;
        }
        statsRef.current = remote;
        setStats(remote);
        if (initialTargetAppliedRef.current) {
          initialTargetAppliedRef.current = false;
        } else {
          const picked = pickAdaptiveWord(
            remote,
            categoryPoolRef.current,
            targetRef.current,
          );
          setTargetWithTrail(picked);
        }
      } catch {
        if (!mountedRef.current) return;
        setStatsLoadError(true);
        if (notify) {
          toast.error(t("wordLoadError"), {
            id: "word-practice-progress-load-error",
          });
        }
      } finally {
        if (mountedRef.current) {
          setIsStatsLoading(false);
        }
      }
    },
    [setTargetWithTrail, t],
  );

  useEffect(() => {
    mountedRef.current = true;
    const controller = new AbortController();
    void loadConfig(controller.signal);
    void loadWordStats();
    return () => {
      mountedRef.current = false;
      controller.abort();
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
      if (captionTimerRef.current) clearTimeout(captionTimerRef.current);
    };
  }, [loadConfig, loadWordStats]);

  const recordAttemptOptimistically = useCallback(
    (
      word: string,
      correct: boolean,
      outcome: WordPracticeOutcome,
      predictedLabel: string | null = null,
      confidence: number | null = null,
    ) => {
      const attempt = {
        id: crypto.randomUUID(),
        word,
        correct,
        outcome,
        predictedLabel,
        confidence,
        modelVersion: modelVersionRef.current,
        attemptedAt: new Date().toISOString(),
        source: sourceRef.current,
      };
      // Subsequent targets in the same session are standard practice_page attempts.
      sourceRef.current = "practice_page";

      const revision = ++statsRevisionRef.current;
      const optimistic = applyWordPracticeAttempt(statsRef.current, attempt);
      statsRef.current = optimistic;
      setStats(optimistic);

      void recordWordPracticeAttempt(attempt, activeLabelsRef.current)
        .then((remote) => {
          if (!mountedRef.current || revision !== statsRevisionRef.current) {
            return;
          }
          statsRef.current = remote;
          setStats(remote);
        })
        .catch(async () => {
          toast.error(t("wordSyncError"), {
            id: "word-practice-attempt-sync-error",
          });
          if (!mountedRef.current || revision !== statsRevisionRef.current) {
            return;
          }
          try {
            const remote = await getWordPracticeStats({
              modelVersion: modelVersionRef.current,
              labels: activeLabelsRef.current,
            });
            if (!mountedRef.current || revision !== statsRevisionRef.current) {
              return;
            }
            statsRef.current = remote;
            setStats(remote);
          } catch {
            // Keep optimistic state until next successful refresh.
          }
        });

      return optimistic;
    },
    [t],
  );

  const stopSessionResources = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (successTimerRef.current) {
      clearTimeout(successTimerRef.current);
      successTimerRef.current = null;
    }
    isSucceedingRef.current = false;
    controllerRef.current?.resetSession();
    controllerRef.current = null;

    stopStream(cameraRef.current?.videoElement);

    extractorRef.current?.close();
    extractorRef.current = null;
    cameraRef.current?.drawLandmarks(null);
    setLiveCaption(null);
    setSuccessFlash(false);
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
        !isSucceedingRef.current &&
        video.readyState >= 2 &&
        video.videoWidth >= 16 &&
        video.videoHeight >= 16
      ) {
        void controller
          .processFrame(
            video,
            performance.now(),
            video.videoWidth,
            video.videoHeight,
          )
          .then((processed) => {
            if (
              !processed ||
              !mountedRef.current ||
              controllerRef.current !== controller
            ) {
              return;
            }
            const latest =
              typeof controller.getLatestRingBufferFrame === "function"
                ? controller.getLatestRingBufferFrame()
                : controller.getRingBufferFrames().at(-1);
            if (latest) {
              cameraRef.current?.drawLandmarks({
                landmarks: latest.landmarks,
                mask: latest.mask,
              });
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
      if (!mountedRef.current || isSucceedingRef.current) return;

      const expectedWord = targetRef.current;

      if (prediction.decision === "INVALID_INPUT") {
        setFeedback({ kind: "invalid" });
        showTransientCaption({ id: prediction.event_id, kind: "invalid" });
        return;
      }

      if (prediction.decision === "UNRECOGNIZED") {
        const hint = prediction.top_k.find(
          (candidate) => candidate.label === expectedWord,
        );
        setFeedback({
          kind: "unrecognized",
          target: expectedWord,
          hintConfidence: hint ? Math.round(hint.confidence * 100) : undefined,
        });
        showTransientCaption({
          id: prediction.event_id,
          kind: "unrecognized",
        });
        return;
      }

      if (prediction.decision === "RECOGNIZED" && prediction.label) {
        if (prediction.label === expectedWord) {
          isSucceedingRef.current = true;
          setSuccessFlash(true);
          setFeedback({ kind: "matched", word: expectedWord });
          showTransientCaption(
            {
              id: prediction.event_id,
              kind: "recognized",
              word: expectedWord,
              matchedTarget: true,
            },
            SUCCESS_PAUSE_MS,
          );

          controllerRef.current?.resetSession();

          const nextStats = recordAttemptOptimistically(
            expectedWord,
            true,
            "matched",
            prediction.label,
            prediction.confidence,
          );

          if (successTimerRef.current) clearTimeout(successTimerRef.current);
          successTimerRef.current = setTimeout(() => {
            if (!mountedRef.current) return;
            const nextWord = pickAdaptiveWord(
              nextStats,
              categoryPoolRef.current,
              expectedWord,
            );
            setTargetWithTrail(nextWord);
            setSuccessFlash(false);
            setFeedback({ kind: "idle" });
            isSucceedingRef.current = false;
          }, SUCCESS_PAUSE_MS);
          return;
        }

        // Mismatched recognized word: record attempt (is_correct = false), stay on same target for immediate retry.
        const pct = Math.round((prediction.confidence ?? 0) * 100);
        setFeedback({
          kind: "mismatched",
          predicted: prediction.label,
          confidence: pct,
          target: expectedWord,
        });
        showTransientCaption({
          id: prediction.event_id,
          kind: "unrecognized",
        });
        recordAttemptOptimistically(
          expectedWord,
          false,
          "mismatched",
          prediction.label,
          prediction.confidence,
        );
      }
    },
    [recordAttemptOptimistically, setTargetWithTrail, showTransientCaption],
  );

  const startCameraSession = useCallback(
    async (options: { facingMode?: CameraFacing; deviceId?: string } = {}) => {
      if (!config?.ready) return;
      stopSessionResources();
      setCameraPhase("requesting");
      setStreamSnapshot(INITIAL_SNAPSHOT);
      setFeedback({ kind: "idle" });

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
      try {
        const rawDelegateParam =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("delegate")
            : null;
        const requestedDelegate = rawDelegateParam
          ? parseDelegatePreference(rawDelegateParam)
          : "CPU";
        const extractor = await createWordExtractorRuntime({ delegate: requestedDelegate });
        if (!mountedRef.current || streamRef.current !== stream) {
          extractor.close();
          return;
        }
        extractorRef.current = extractor;

        const controller = new WordStreamController({
          config,
          extractor,
          // Keep guided practice out of free-recognition word_recognition_events history.
          predictFn: (payload, opts) =>
            wordApi.predict(payload, { ...opts, persistEvent: false }),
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
    [
      config,
      facingMode,
      handlePrediction,
      openStream,
      startLoop,
      stopSessionResources,
      streamRef,
    ],
  );

  useEffect(() => {
    if (prevDeviceIdRef.current === selectedDeviceId) return;
    prevDeviceIdRef.current = selectedDeviceId;
    if (cameraPhase === "active" && selectedDeviceId) {
      void startCameraSession({ deviceId: selectedDeviceId });
    }
  }, [cameraPhase, selectedDeviceId, startCameraSession]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && controllerRef.current) {
        controllerRef.current.resetSession();
        cameraRef.current?.drawLandmarks(null);
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const stopCameraSession = useCallback(() => {
    stopSessionResources();
    setCameraPhase("idle");
    setStreamSnapshot(INITIAL_SNAPSHOT);
    setFeedback({ kind: "idle" });
  }, [stopSessionResources]);

  const handleFlipCamera = useCallback(() => {
    const nextFacing = nextFacingMode();
    if (cameraPhase === "active") {
      void startCameraSession({ facingMode: nextFacing, deviceId: "" });
    }
  }, [cameraPhase, nextFacingMode, startCameraSession]);

  const handleSelectCategory = useCallback(
    (category: WordCategoryKey) => {
      setSelectedCategory(category);
      const nextPool =
        category === "all"
          ? activeLabels
          : activeLabels.filter(
              (label) => categorizeBisindoWord(label) === category,
            );
      if (nextPool.length > 0 && !nextPool.includes(targetRef.current)) {
        const nextWord = pickAdaptiveWord(statsRef.current, nextPool);
        setTargetWithTrail(nextWord);
        setFeedback({ kind: "idle" });
        controllerRef.current?.resetSession();
      }
    },
    [activeLabels, setTargetWithTrail],
  );

  const handlePickManualTarget = useCallback(
    (nextWord: string) => {
      if (isSucceedingRef.current) return;
      const valid = resolveWordLabel(nextWord, activeLabels);
      if (!valid) return;
      setTargetWithTrail(valid);
      setFeedback({ kind: "idle" });
      controllerRef.current?.resetSession();
    },
    [activeLabels, setTargetWithTrail],
  );

  const handleSkip = useCallback(() => {
    if (isSucceedingRef.current) return;
    controllerRef.current?.resetSession();
    const nextStats = recordAttemptOptimistically(target, false, "skipped");
    const nextWord = pickAdaptiveWord(nextStats, categoryPool, target);
    setTargetWithTrail(nextWord);
    setFeedback({ kind: "idle" });
  }, [categoryPool, recordAttemptOptimistically, setTargetWithTrail, target]);

  const handleResetProgress = useCallback(() => {
    const revision = ++statsRevisionRef.current;
    const empty = createDefaultWordPracticeStats(activeLabelsRef.current);
    statsRef.current = empty;
    setStats(empty);
    const nextWord = pickAdaptiveWord(empty, categoryPoolRef.current);
    setTargetWithTrail(nextWord);
    setFeedback({ kind: "idle" });

    void resetWordPracticeStats({
      modelVersion: modelVersionRef.current,
      labels: activeLabelsRef.current,
    })
      .then((remote) => {
        if (!mountedRef.current || revision !== statsRevisionRef.current) {
          return;
        }
        statsRef.current = remote;
        setStats(remote);
        toast.success(t("wordResetSuccess"));
      })
      .catch(async () => {
        toast.error(t("wordResetError"));
        if (!mountedRef.current || revision !== statsRevisionRef.current) {
          return;
        }
        try {
          const remote = await getWordPracticeStats({
            modelVersion: modelVersionRef.current,
            labels: activeLabelsRef.current,
          });
          if (!mountedRef.current || revision !== statsRevisionRef.current) {
            return;
          }
          statsRef.current = remote;
          setStats(remote);
        } catch {
          // Keep empty optimistic state until next refresh.
        }
      });
  }, [setTargetWithTrail, t]);

  const isActive = cameraPhase === "active";
  const serviceReady = Boolean(config?.ready);
  const statusTone =
    cameraPhase === "requesting" ||
    cameraPhase === "loading-extractor" ||
    streamSnapshot.isPredicting
      ? "processing"
      : isActive && streamSnapshot.segmenterState === "COLLECTING"
        ? "hand"
        : "no-hand";

  const weakWords = useMemo(
    () =>
      Object.entries(stats.byWord)
        .filter(([, s]) => s.attempts > 0 && s.correct / s.attempts < 0.7)
        .sort((a, b) => a[1].correct / a[1].attempts - b[1].correct / b[1].attempts)
        .map(([label]) => label)
        .slice(0, 5),
    [stats.byWord],
  );

  const accuracyPct =
    stats.totalAttempts === 0
      ? 0
      : Math.round((stats.correctAttempts / stats.totalAttempts) * 100);

  const activeStep: "ready" | "signing" | "predicting" =
    streamSnapshot.isPredicting
      ? "predicting"
      : streamSnapshot.segmenterState === "COLLECTING"
        ? "signing"
        : "ready";

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-cohere-canvas text-cohere-ink">
      <div
        className="grid min-h-full gap-4 p-3 md:gap-5 md:p-6 lg:grid-cols-[300px_minmax(0,1fr)_320px] lg:p-8"
        style={{
          paddingBottom:
            "calc(1.5rem + var(--workspace-mobile-nav-offset, 0px))",
        }}
      >
        {/* LEFT COLUMN: Target Word + Video Guide + Stats */}
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <section className="rounded-sm border border-cohere-hairline bg-cohere-stone p-4 md:p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <p className="text-mono-label text-[12px] text-cohere-slate">
                {t("target")}
              </p>
              <span className="rounded-full border border-cohere-hairline bg-cohere-canvas px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-cohere-slate">
                {wordsT(`vocabCategories.${categorizeBisindoWord(target)}`)}
              </span>
            </div>

            <h2 className="mb-4 font-display text-3xl leading-tight text-cohere-ink sm:text-[34px]">
              {target}
            </h2>

            <div className="overflow-hidden rounded-[18px] border border-cohere-hairline bg-cohere-canvas">
              <WordReferenceVideo label={target} mode="target" />
            </div>

            {/* Category filter + quick word selector */}
            <div className="mt-4 space-y-3 border-t border-cohere-hairline pt-4">
              <div
                className="flex flex-wrap gap-1.5"
                role="group"
                aria-label={t("categoryFilter")}
              >
                {WORD_CATEGORY_ORDER.map((category) => {
                  const active = selectedCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectCategory(category)}
                      className={cn(
                        "inline-flex min-h-8 items-center rounded-full border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                        active
                          ? "border-cohere-coral bg-cohere-coral/15 text-cohere-ink"
                          : "border-cohere-hairline bg-cohere-canvas text-cohere-body-muted hover:text-cohere-ink",
                      )}
                    >
                      {wordsT(`vocabCategories.${category}`)}
                    </button>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="word-practice-target-select"
                  className="sr-only"
                >
                  {t("chooseTarget")}
                </label>
                <select
                  id="word-practice-target-select"
                  value={target}
                  onChange={(event) => handlePickManualTarget(event.target.value)}
                  className="min-h-10 w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 text-sm text-cohere-ink focus-visible:border-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                >
                  {categoryPool.map((word) => (
                    <option key={word} value={word}>
                      {word}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          <section className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-4 md:p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="text-mono-label text-[12px] text-cohere-slate">
                {t("performance")}
              </p>
              {isStatsLoading ? (
                <span role="status" aria-label={t("loading")}>
                  <Loader2
                    className="size-4 animate-spin text-cohere-slate"
                    aria-hidden="true"
                  />
                </span>
              ) : statsLoadError ? (
                <button
                  type="button"
                  onClick={() => void loadWordStats({ notify: true })}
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
                [t("precision"), `${accuracyPct}%`],
                [t("streak"), stats.currentStreak],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="border-t border-cohere-hairline pt-3"
                >
                  <p className="text-[12px] text-cohere-slate">{label}</p>
                  <p className="mt-1 text-[28px] leading-none tabular-nums text-cohere-ink">
                    {value}
                  </p>
                </div>
              ))}
            </div>

            {weakWords.length > 0 && (
              <div className="mt-6 border-t border-cohere-hairline pt-5">
                <p className="mb-3 text-mono-label text-[11px] text-cohere-slate">
                  {t("focusQueue")}
                </p>
                <div className="flex flex-wrap gap-2">
                  {weakWords.map((word) => (
                    <button
                      key={word}
                      type="button"
                      onClick={() => handlePickManualTarget(word)}
                      aria-label={t("focusWordAria", { word })}
                      className={cn(
                        "rounded-[30px] border px-3 py-1 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                        word === target
                          ? "border-cohere-green bg-cohere-pale-green text-cohere-green dark:border-emerald-400/40 dark:bg-emerald-950/70 dark:text-emerald-300"
                          : "border-cohere-hairline bg-cohere-canvas text-cohere-slate hover:border-cohere-ink/40 hover:text-cohere-ink",
                      )}
                    >
                      {word}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* CENTER COLUMN: Camera Stage */}
        <section className="flex min-w-0 flex-col gap-3 md:gap-4">
          {configError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-[var(--color-error)]/40 bg-cohere-canvas px-4 py-3"
            >
              <div className="flex items-center gap-2 text-sm text-cohere-ink">
                <ShieldAlert
                  className="size-4 shrink-0 text-[var(--color-error)]"
                  aria-hidden="true"
                />
                <span>{t("wordConfigError")}</span>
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
              className="rounded-sm border border-cohere-hairline bg-cohere-stone px-4 py-3 text-xs text-cohere-body-muted"
            >
              {t("wordModelNotReady")}
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <StatusBadge status={statusTone} />
            <TrailIndicator trail={trail} />
          </div>

          <div className="relative overflow-hidden rounded-[18px]">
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
              showScanline={true}
              liveCaption={liveCaption}
              justRecognized={isSuccessFlash}
              quietProgress={streamSnapshot.quietProgress}
              isHoldingQuiet={streamSnapshot.isHoldingQuiet}
              practiceTargetWord={target}
              onStartCamera={() => void startCameraSession({ facingMode })}
              onStopCamera={stopCameraSession}
              onToggleMirror={toggleMirrored}
              onFlipCamera={handleFlipCamera}
            />
            <SuccessOverlay show={isSuccessFlash} letter={target} />
          </div>

          <p className="px-1 text-xs text-cohere-body-muted">
            {wordsT("positionGuide")}
          </p>
        </section>

        {/* RIGHT COLUMN: Segment Status + Feedback + Controls */}
        <div className="flex min-w-0 flex-col gap-4 md:gap-5">
          <section className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-5">
            <p className="text-mono-label text-[12px] text-cohere-slate">
              {t("segmentStatusTitle")}
            </p>

            <ol className="mt-4 space-y-2">
              {(["ready", "signing", "predicting"] as const).map((step, idx) => {
                const current = isActive && activeStep === step;
                return (
                  <li
                    key={step}
                    aria-current={current ? "step" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-sm border px-3 py-2 text-xs transition-colors",
                      current
                        ? "border-cohere-ink bg-cohere-stone font-medium text-cohere-ink"
                        : "border-cohere-hairline bg-cohere-canvas text-cohere-slate",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px]",
                        current
                          ? "bg-cohere-primary text-white dark:bg-cohere-ink dark:text-cohere-canvas"
                          : "bg-cohere-stone text-cohere-slate",
                      )}
                    >
                      {idx + 1}
                    </span>
                    <span>{t(`segmentSteps.${step}`)}</span>
                  </li>
                );
              })}
            </ol>

            {/* Live feedback box */}
            <div
              role="status"
              aria-live="polite"
              className={cn(
                "mt-4 rounded-sm border p-3.5 text-xs leading-relaxed",
                feedback.kind === "matched"
                  ? "border-cohere-green/50 bg-cohere-pale-green text-cohere-green dark:border-emerald-400/40 dark:bg-emerald-950/60 dark:text-emerald-200"
                  : feedback.kind === "mismatched"
                    ? "border-[var(--color-error)]/40 bg-cohere-stone text-cohere-ink"
                    : "border-cohere-hairline bg-cohere-stone/60 text-cohere-body-muted",
              )}
            >
              <div className="flex items-start gap-2">
                {feedback.kind === "matched" ? (
                  <CheckCircle2
                    className="mt-0.5 size-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : feedback.kind === "mismatched" ||
                  feedback.kind === "invalid" ? (
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0 text-[var(--color-error)]"
                    aria-hidden="true"
                  />
                ) : (
                  <HelpCircle
                    className="mt-0.5 size-4 shrink-0 text-cohere-slate"
                    aria-hidden="true"
                  />
                )}
                <p>
                  {feedback.kind === "idle" &&
                    (streamSnapshot.lastDroppedSegment
                      ? t("feedback.dropped")
                      : t("feedback.idle"))}
                  {feedback.kind === "matched" &&
                    t("feedback.matched", { word: feedback.word })}
                  {feedback.kind === "mismatched" &&
                    t("feedback.mismatched", {
                      predicted: feedback.predicted,
                      confidence: feedback.confidence,
                      target: feedback.target,
                    })}
                  {feedback.kind === "unrecognized" &&
                    (typeof feedback.hintConfidence === "number"
                      ? t("feedback.unrecognizedHint", {
                          target: feedback.target,
                          confidence: feedback.hintConfidence,
                        })
                      : t("feedback.unrecognized"))}
                  {feedback.kind === "invalid" && t("feedback.invalid")}
                </p>
              </div>
            </div>

            <p className="mt-3 text-[11px] text-cohere-slate">
              {t("segmentHint")}
            </p>
          </section>

          <section className="rounded-sm border border-cohere-hairline bg-cohere-stone p-5">
            <p className="mb-5 text-mono-label text-[12px] text-cohere-slate">
              {t("controls")}
            </p>
            <div className="flex flex-col gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={handleSkip}
                disabled={isSuccessFlash}
                className="min-h-11 justify-between sm:min-h-10"
              >
                {t("skipTarget")}{" "}
                <ChevronRight className="size-4" aria-hidden="true" />
              </Button>

              <Dialog
                open={configOpen}
                onOpenChange={(nextOpen) => {
                  setConfigOpen(nextOpen);
                  if (!nextOpen) setConfirmReset(false);
                }}
              >
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 justify-between sm:min-h-10"
                  >
                    {t("sessionConfigShort")}{" "}
                    <Sliders className="size-4" aria-hidden="true" />
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-[420px] rounded-lg border-cohere-hairline bg-cohere-canvas p-6 text-cohere-ink">
                  <DialogHeader>
                    <DialogTitle className="text-[24px] leading-[1.3]">
                      {t("sessionConfig")}
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      {t("sessionConfigDescription")}
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-4 border-t border-cohere-hairline pt-4">
                      <label
                        htmlFor="word-practice-skeleton"
                        className="text-[14px] text-cohere-ink"
                      >
                        {t("skeletonOverlay")}
                      </label>
                      <Switch
                        id="word-practice-skeleton"
                        checked={showLandmarks}
                        onCheckedChange={setShowLandmarks}
                        aria-label={t("skeletonOverlay")}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-4 border-t border-cohere-hairline pt-4">
                      <label
                        htmlFor="word-practice-insight-metrics"
                        className="text-[14px] text-cohere-ink"
                      >
                        {t("insightMetrics")}
                      </label>
                      <Switch
                        id="word-practice-insight-metrics"
                        checked={statsOpen}
                        onCheckedChange={setStatsOpen}
                        aria-label={t("insightMetrics")}
                      />
                    </div>

                    {confirmReset ? (
                      <div className="space-y-3 rounded-md border border-cohere-error/40 bg-cohere-stone p-4">
                        <p className="text-sm font-medium text-cohere-ink">
                          {t("wordResetConfirmTitle")}
                        </p>
                        <p className="text-xs leading-relaxed text-cohere-body-muted">
                          {t("wordResetConfirmBody")}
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

              <Button
                type="button"
                variant="outline"
                className="min-h-11 justify-between sm:min-h-10"
                onClick={stopCameraSession}
              >
                {t("resetCamera")}
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => setShowLandmarks((prev) => !prev)}
                aria-pressed={showLandmarks}
                className="min-h-11 justify-between sm:min-h-10"
              >
                {showLandmarks ? t("hideSkeleton") : t("showSkeleton")}
              </Button>

              <Button
                asChild
                variant="ghost"
                className="min-h-11 justify-between sm:min-h-10"
              >
                <Link href="/reference?mode=words">
                  <span>{t("openReference")}</span>
                  <BookOpen className="size-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </section>

          <StatsDrawer
            open={statsOpen}
            stats={stats}
            weakLetters={weakWords}
            target={target}
          />
        </div>
      </div>
    </div>
  );
}
