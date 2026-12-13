"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { DatasetErrorNotice } from "./DatasetFeedback";
import { DatasetApiError, datasetApi } from "@/lib/dataset/api";
import ContributionSequence from "./ContributionSequence";
import type { RawRetentionState } from "@/lib/dataset/types";

function canBrowserPlayMime(mime: string | null | undefined): boolean {
  const base = (mime || "").split(";")[0].trim().toLowerCase();
  if (!base || typeof document === "undefined") return true;
  const probe = document.createElement("video");
  if (typeof probe.canPlayType !== "function") return true;
  // Non-media environments (e.g., jsdom) return "" for every format including MP4;
  // only treat base as unsupported when the browser reports MP4 playback capability.
  if (probe.canPlayType("video/mp4") === "") return true;
  return probe.canPlayType(base) !== "";
}

export default function PrivateContributionVideo({
  id,
  autoLoad = false,
  rawRetentionState = "RETAINED",
  mimeType = null,
}: {
  id: string;
  autoLoad?: boolean;
  rawRetentionState?: RawRetentionState;
  mimeType?: string | null;
}) {
  const t = useTranslations("workspace.contributions");
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [purgedByServer, setPurgedByServer] = useState(false);
  const purged = rawRetentionState === "PURGED" || purgedByServer;
  const [busy, setBusy] = useState(false);
  const [playOnLoad, setPlayOnLoad] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const video = useRef<HTMLVideoElement>(null);
  const controller = useRef<AbortController | null>(null);
  const objectUrl = useRef<string | null>(null);
  const activeCompat = useRef(false);
  const compatRetried = useRef(false);
  const release = useCallback(() => {
    controller.current?.abort();
    const media = video.current;
    if (media) { media.pause(); media.removeAttribute("src"); media.load(); }
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = null;
  }, []);
  useEffect(() => {
    activeCompat.current = false;
    compatRetried.current = false;
    return () => release();
  }, [id, purged, release]);

  const load = useCallback(async (forceCompat = false) => {
    if (purged) return;
    release();
    const request = new AbortController();
    controller.current = request;
    setBusy(true); setError(null); setUrl(null); setFailed(false);
    const useCompat = forceCompat || !canBrowserPlayMime(mimeType);
    activeCompat.current = useCompat;
    if (useCompat) compatRetried.current = true;
    try {
      let blob = useCompat
        ? await datasetApi.playback(id, request.signal, { compat: true })
        : await datasetApi.playback(id, request.signal);
      if (request.signal.aborted) return;
      if (!useCompat && !canBrowserPlayMime(blob.type)) {
        activeCompat.current = true;
        compatRetried.current = true;
        blob = await datasetApi.playback(id, request.signal, { compat: true });
        if (request.signal.aborted) return;
      }
      objectUrl.current = URL.createObjectURL(blob);
      setUrl(objectUrl.current);
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof DatasetApiError && (cause.status === 410 || cause.code === "raw_video_purged")) {
          setPurgedByServer(true);
          setError(null);
        } else {
          setError(cause);
        }
      }
    } finally { if (!request.signal.aborted) setBusy(false); }
  }, [id, mimeType, purged, release]);
  useEffect(() => { if (autoLoad && !purged) void load(); }, [autoLoad, purged, load]);
  function replay() {
    if (url && video.current) {
      video.current.currentTime = 0;
      void video.current.play().catch(() => undefined);
    } else {
      setPlayOnLoad(true);
      void load(compatRetried.current);
    }
  }
  if (purged) return <ContributionSequence id={id} autoPlay={autoLoad || playOnLoad} />;
  return <section className="min-w-0 space-y-4" aria-label={t("privatePlayback")}>
    <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-[22px] border border-cohere-hairline bg-cohere-stone">
      {url ? <video key={url} ref={video} src={url} autoPlay={autoLoad || playOnLoad} controls playsInline preload="metadata"
        aria-label={t("privatePlayback")} className="h-full w-full object-contain" onError={event => {
          const mediaError = event.currentTarget.error;
          console.warn("contribution_video_playback_error", {
            id, compat: activeCompat.current, code: mediaError?.code ?? null, message: mediaError?.message ?? "",
          });
          if (!activeCompat.current && !compatRetried.current) {
            compatRetried.current = true;
            setPlayOnLoad(true);
            void load(true);
            return;
          }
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
