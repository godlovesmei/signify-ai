"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "motion/react";
import { Pause, Play, RefreshCw, RotateCcw, VideoOff } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { getWordReferenceVideoUrl } from "@/lib/words/wordCatalog";

export type WordReferenceVideoMode = "card" | "target" | "modal" | "compact";

export interface WordReferenceVideoProps {
  label: string;
  mode?: WordReferenceVideoMode;
  modelVersion?: string;
  className?: string;
  onExpand?: () => void;
  expandAriaLabel?: string;
}

function WordReferenceVideoPlayer({
  label,
  mode = "card",
  modelVersion,
  className,
}: Omit<WordReferenceVideoProps, "onExpand" | "expandAriaLabel">) {
  const t = useTranslations("workspace.words.referenceVideo");
  const reduceMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const isAutoPlayMode = mode === "target" || mode === "modal";
  const [inView, setInView] = useState(mode !== "card");
  const [hasEnteredView, setHasEnteredView] = useState(mode !== "card");
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 0.5>(1);
  const [hasError, setHasError] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  const videoUrl = getWordReferenceVideoUrl(label, { modelVersion });

  useEffect(() => {
    if (mode !== "card") return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setInView(entry.isIntersecting);
        if (entry.isIntersecting) {
          setHasEnteredView(true);
        } else {
          const video = videoRef.current;
          if (video && !video.paused) {
            video.pause();
          }
        }
      },
      { rootMargin: "200px" },
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [mode]);

  const safePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video || hasError) return;
    video.playbackRate = playbackRate;
    const promise = video.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => {
        setIsPlaying(false);
      });
    }
  }, [hasError, playbackRate]);

  const safePause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    if (!isAutoPlayMode || reduceMotion || !videoUrl || hasError) return;
    if (!inView) return;
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = playbackRate;
    const promise = video.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch(() => undefined);
    }
  }, [hasError, inView, isAutoPlayMode, playbackRate, reduceMotion, retryCount, videoUrl]);

  const handleTogglePlay = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      safePlay();
    } else {
      safePause();
    }
  };

  const handleReplay = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = 0;
    safePlay();
  };

  const handleToggleSpeed = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setPlaybackRate((prev) => (prev === 1 ? 0.5 : 1));
  };

  const handleRetry = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setHasError(false);
    setIsPlaying(false);
    setRetryCount((prev) => prev + 1);
  };

  const handlePointerEnter = () => {
    if (mode !== "card" || reduceMotion || !inView) return;
    safePlay();
  };

  const handlePointerLeave = () => {
    if (mode !== "card") return;
    safePause();
  };

  const showDetailedControls = mode === "target" || mode === "modal";
  const showUnavailable = !videoUrl || hasError;
  const shouldLoadMetadata =
    hasEnteredView ||
    mode !== "card" ||
    typeof IntersectionObserver === "undefined";

  return (
    <div
      ref={containerRef}
      onMouseEnter={handlePointerEnter}
      onMouseLeave={handlePointerLeave}
      className={cn(
        "relative aspect-[4/3] w-full overflow-hidden bg-cohere-stone",
        className,
      )}
    >
      {showUnavailable ? (
        <div className="flex size-full flex-col items-center justify-center gap-1.5 p-3 text-center text-cohere-slate">
          <VideoOff
            className={cn(mode === "compact" ? "size-4" : "size-5")}
            aria-hidden="true"
          />
          {mode !== "compact" && (
            <>
              <p className="text-[11px] font-medium text-cohere-body-muted">
                {t("unavailable")}
              </p>
              {mode !== "card" && (
                <p className="max-w-[220px] text-[10px] leading-relaxed text-cohere-slate">
                  {t("unavailableHint")}
                </p>
              )}
              {videoUrl && (
                <button
                  type="button"
                  onClick={handleRetry}
                  className="mt-1 inline-flex min-h-8 items-center gap-1 rounded-full border border-cohere-hairline bg-cohere-canvas px-2.5 text-[11px] font-medium text-cohere-ink transition-colors hover:bg-cohere-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  <span>{t("retry")}</span>
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          <video
            key={`${videoUrl}#${retryCount}`}
            ref={videoRef}
            src={videoUrl}
            crossOrigin="anonymous"
            muted
            loop
            playsInline
            preload={shouldLoadMetadata ? "metadata" : "none"}
            disablePictureInPicture
            controlsList="nodownload"
            aria-label={t("ariaLabel", { word: label })}
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onError={() => {
              setIsPlaying(false);
              setHasError(true);
            }}
            className="size-full object-cover"
          />

          {mode === "card" && (
            <button
              type="button"
              onClick={handleTogglePlay}
              aria-label={
                isPlaying
                  ? t("pause", { word: label })
                  : t("play", { word: label })
              }
              className="absolute bottom-2.5 right-2.5 inline-flex size-9 items-center justify-center rounded-full border border-white/20 bg-cohere-primary/80 text-white backdrop-blur-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
            >
              {isPlaying ? (
                <Pause className="size-3.5" aria-hidden="true" />
              ) : (
                <Play className="size-3.5 translate-x-[1px]" aria-hidden="true" />
              )}
            </button>
          )}

          {showDetailedControls && (
            <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={
                    isPlaying
                      ? t("pause", { word: label })
                      : t("play", { word: label })
                  }
                  className="inline-flex size-9 items-center justify-center rounded-full border border-white/20 bg-cohere-primary/80 text-white backdrop-blur-sm transition-colors hover:bg-cohere-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                >
                  {isPlaying ? (
                    <Pause className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Play className="size-3.5 translate-x-[1px]" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleReplay}
                  aria-label={t("replay", { word: label })}
                  className="inline-flex size-9 items-center justify-center rounded-full border border-white/20 bg-cohere-primary/80 text-white backdrop-blur-sm transition-colors hover:bg-cohere-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleToggleSpeed}
                aria-pressed={playbackRate === 0.5}
                aria-label={t("speedToggleAria", {
                  rate: playbackRate === 1 ? "0.5x" : "1x",
                })}
                className={cn(
                  "inline-flex min-h-9 items-center rounded-full border px-2.5 font-mono text-[11px] font-medium tabular-nums backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                  playbackRate === 0.5
                    ? "border-cohere-coral bg-cohere-coral text-white"
                    : "border-white/20 bg-cohere-primary/80 text-white hover:bg-cohere-primary",
                )}
              >
                {playbackRate === 0.5 ? "0.5×" : "1×"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function WordReferenceVideo(props: WordReferenceVideoProps) {
  return (
    <WordReferenceVideoPlayer
      key={`${props.label}:${props.modelVersion ?? "default"}`}
      label={props.label}
      mode={props.mode}
      modelVersion={props.modelVersion}
      className={props.className}
    />
  );
}
