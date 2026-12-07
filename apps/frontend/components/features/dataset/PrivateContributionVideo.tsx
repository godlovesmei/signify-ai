"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, LockKeyhole, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { DatasetErrorNotice } from "./DatasetFeedback";
import { DatasetApiError, datasetApi } from "@/lib/dataset/api";
import { formatFileSize } from "@/lib/dataset/format";
import type { PreprocessingSnapshot, RawRetentionState } from "@/lib/dataset/types";

export default function PrivateContributionVideo({
  id,
  autoLoad = false,
  rawRetentionState = "RETAINED",
  preprocessing = null,
}: {
  id: string;
  autoLoad?: boolean;
  rawRetentionState?: RawRetentionState;
  preprocessing?: PreprocessingSnapshot | null;
}) {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [purged, setPurged] = useState(rawRetentionState === "PURGED");
  const [busy, setBusy] = useState(false);
  const [playOnLoad, setPlayOnLoad] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const video = useRef<HTMLVideoElement>(null);
  const controller = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  useEffect(() => { setPurged(rawRetentionState === "PURGED"); }, [rawRetentionState, id]);
  const release = useCallback(() => {
    controller.current?.abort();
    const media = video.current;
    if (media) { media.pause(); media.removeAttribute("src"); media.load(); }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, []);
  useEffect(() => () => release(), [id, release]);

  const load = useCallback(async () => {
    if (purged) return;
    release();
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError(null); setUrl(null); setFailed(false);
    try {
      const blob = await datasetApi.playback(id, request.signal);
      if (request.signal.aborted) return;
      objectUrl.current = URL.createObjectURL(blob);
      setUrl(objectUrl.current);
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof DatasetApiError && (cause.status === 410 || cause.code === "raw_video_purged")) {
          setPurged(true);
          setError(null);
        } else {
          setError(cause);
        }
      }
    } finally { if (!request.signal.aborted) setBusy(false); }
  }, [id, purged, release]);
  useEffect(() => { if (autoLoad && !purged) void load(); }, [autoLoad, purged, load]);
  function replay() {
    if (url && video.current) {
      video.current.currentTime = 0;
      void video.current.play().catch(() => undefined);
    } else {
      setPlayOnLoad(true);
      void load();
    }
  }
  if (purged) {
    return <section className="min-w-0 space-y-4" aria-label={t("privatePlayback")}>
      <div className="flex aspect-[4/3] flex-col items-center justify-center gap-3 overflow-hidden rounded-[22px] border border-cohere-hairline bg-cohere-stone p-6 text-center">
        <Archive className="size-8 text-cohere-body-muted" aria-hidden="true" />
        <p className="font-medium text-sm">{t("rawPurgedTitle")}</p>
        <p className="max-w-md text-xs leading-5 text-cohere-body-muted">{t("rawPurgedBody")}</p>
        {preprocessing?.frame_count != null && <p className="text-xs text-cohere-body-muted">
          {t("rawPurgedSummary", {
            frames: preprocessing.frame_count,
            resolution: preprocessing.output_width && preprocessing.output_height
              ? `${preprocessing.output_width} × ${preprocessing.output_height}` : "—",
            size: preprocessing.artifact_size_bytes != null
              ? formatFileSize(preprocessing.artifact_size_bytes, locale) : "—",
          })}
        </p>}
      </div>
    </section>;
  }
  return <section className="min-w-0 space-y-4" aria-label={t("privatePlayback")}>
    <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[22px] border border-cohere-hairline bg-cohere-stone">
      {url ? <video key={url} ref={video} src={url} autoPlay={autoLoad || playOnLoad} controls playsInline preload="metadata"
        aria-label={t("privatePlayback")} className="h-full w-full object-contain" onError={() => {
          release(); setUrl(null); setFailed(true);
        }} /> : <div className="flex flex-col items-center gap-3 p-6 text-center text-cohere-body-muted">
          <LockKeyhole className="size-8" aria-hidden="true" />
          <p className="text-sm">{t(failed ? "videoPlaybackFailed" : "videoPrivate")}</p>
        </div>}
    </div>
    {error != null && <DatasetErrorNotice error={error} />}
    <Button variant="outline" className="min-h-11 w-full sm:w-auto" isLoading={busy} onClick={replay}>
      <RefreshCw className="size-4" />{t(url || failed ? "replayVideo" : "loadVideo")}
    </Button>
    <p className="text-sm leading-5 text-cohere-body-muted">{t("signedNote")}</p>
  </section>;
}
