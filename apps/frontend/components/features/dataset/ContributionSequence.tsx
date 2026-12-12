"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Film, Maximize, Minimize, Pause, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useFullscreen } from "@/hooks/useFullscreen";
import { datasetApi } from "@/lib/dataset/api";
import { formatDuration } from "@/lib/dataset/format";
import type { SequenceTimeline } from "@/lib/dataset/sequence";

export default function ContributionSequence({ id, autoPlay }: { id: string; autoPlay: boolean }) {
  const [attempt, setAttempt] = useState(0);
  return <SequencePlayer key={id + ":" + attempt} id={id} autoPlay={autoPlay}
    retry={() => setAttempt(n => n + 1)} />;
}

function SequencePlayer({ id, autoPlay, retry }: { id: string; autoPlay: boolean; retry: () => void }) {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  const container = useRef<HTMLDivElement>(null);
  const { isFullscreen, toggleFullscreen } = useFullscreen(container);
  const [timeline, setTimeline] = useState<SequenceTimeline | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(autoPlay);
  const [elapsed, setElapsed] = useState(0);
  const playhead = useRef(0);

  useEffect(() => {
    if (failed) return;
    const controller = new AbortController();
    const urls: string[] = [];
    void datasetApi.sequence(id, controller.signal, manifest => {
      if (!controller.signal.aborted) setTimeline(manifest);
    }, blob => {
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      urls.push(url);
      setFrames(current => [...current, url]);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, [id, failed]);

  const duration = timeline?.duration_ms ?? 0;
  const availableUntil = timeline?.frames[frames.length]?.[0] ?? duration;
  const buffered = useRef(0);
  useEffect(() => { buffered.current = availableUntil; }, [availableUntil]);
  useEffect(() => {
    if (!playing || failed || !timeline) return;
    const stamps = timeline.frames;
    let previousTick = performance.now();
    let lastPaint = -1;
    let nextPaint = 0;
    let animation: number;
    function advance(now: number) {
      // Freeze the media clock at the buffer boundary, including after a seek.
      const start = playhead.current;
      const time = Math.max(start, Math.min(start + now - previousTick, buffered.current));
      previousTick = now;
      playhead.current = time;
      if (time < lastPaint || time >= nextPaint) {
        setElapsed(time);
        lastPaint = time;
        nextPaint = stamps.find(([stamp]) => stamp > time)?.[0] ?? duration;
      }
      if (time >= duration) setPlaying(false);
      else animation = requestAnimationFrame(advance);
    }
    animation = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(animation);
  }, [playing, failed, timeline, duration]);

  function seek(time: number) {
    playhead.current = time;
    setElapsed(time);
    if (time === duration) setPlaying(false);
  }
  function togglePlay() {
    if (elapsed >= duration) return replay();
    setElapsed(playhead.current);
    setPlaying(value => !value);
  }
  function replay() {
    seek(0);
    setPlaying(true);
  }

  const nextIndex = timeline?.frames.findIndex(([stamp]) => stamp > elapsed) ?? 0;
  const index = nextIndex < 0 ? (timeline?.frames.length ?? 1) - 1 : Math.max(0, nextIndex - 1);
  const src = frames[index];
  const nextFrame = frames[index + 1];
  useEffect(() => {
    if (!playing || failed || !nextFrame) return;
    const image = new window.Image();
    image.decoding = "async";
    image.src = nextFrame;
    void image.decode?.().catch(() => undefined);
    return () => image.removeAttribute("src");
  }, [playing, failed, nextFrame]);
  const timeText = formatDuration(elapsed, locale) + " / " + formatDuration(duration, locale);
  const FullscreenIcon = isFullscreen ? Minimize : Maximize;

  return <section className="min-w-0 space-y-3" aria-label={t("sequencePreview")}>
    <div ref={container} className="flex flex-col overflow-hidden rounded-[22px] border border-cohere-hairline bg-cohere-stone fullscreen:h-full fullscreen:rounded-none">
      <div className="relative flex aspect-[4/3] min-h-0 items-center justify-center" style={isFullscreen ? { flex: 1 } : undefined}>
        {failed ? <div role="status" className="flex max-w-md flex-col items-center gap-3 p-5 text-center">
          <Film className="size-7 text-cohere-body-muted" aria-hidden="true" />
          <p className="text-sm">{t("sequenceUnavailable")}</p>
          <Button variant="outline" onClick={retry}>{t("retry")}</Button>
        </div> : src ? <Image fill unoptimized loading="eager" src={src} alt={t("sequencePreview")}
          className="object-contain" onError={() => setFailed(true)} />
          : <p role="status" className="text-sm text-cohere-body-muted">{t("sequenceLoading")}</p>}
      </div>
      {!failed && timeline && frames.length > 0 && <div className="space-y-1 border-t border-cohere-hairline bg-cohere-canvas px-3 py-2">
        <input type="range" min={0} max={duration} step="any" value={elapsed}
          aria-label={t("sequenceProgress")} aria-valuetext={timeText}
          onChange={event => seek(Number(event.target.value))}
          className="block h-6 w-full cursor-pointer accent-cohere-ink" />
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label={t(playing ? "sequencePause" : "sequencePlay")}
            onClick={togglePlay}>
            {playing ? <Pause /> : <Play />}
          </Button>
          <Button variant="ghost" size="icon" aria-label={t("replayVideo")} onClick={replay}><RotateCcw /></Button>
          <span className="grow text-xs tabular-nums text-cohere-body-muted">{timeText}</span>
          {typeof document !== "undefined" && document.fullscreenEnabled && <Button variant="ghost" size="icon"
            aria-label={t(isFullscreen ? "exitFullscreen" : "enterFullscreen")} onClick={toggleFullscreen}><FullscreenIcon /></Button>}
        </div>
      </div>}
    </div>
    <p className="text-xs leading-5 text-cohere-body-muted">{t(failed ? "originalRemoved" : "sequenceNotice")}</p>
  </section>;
}
