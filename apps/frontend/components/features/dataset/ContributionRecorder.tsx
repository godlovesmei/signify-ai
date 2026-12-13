"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Camera, Circle, Square, RotateCcw, Send, ShieldCheck, Play, FileVideo } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link, useRouter } from "@/i18n/navigation";
import PageHeader from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { DatasetErrorNotice, DatasetLoading, VideoSizeError } from "./DatasetFeedback";
import { DatasetReviewDialog } from "./DatasetReviewNotice";
import ContributionGuide, { RecordingTips } from "./ContributionGuide";
import { DatasetApiError, datasetApi, uploadContribution } from "@/lib/dataset/api";
import { formatDuration, formatFileSize } from "@/lib/dataset/format";
import { getDatasetConsent } from "@/lib/dataset/config";
import { useContributionAssessment } from "@/hooks/useContributionAssessment";
import { useDatasetRecorder } from "@/hooks/useDatasetRecorder";
import type { ClientAssessmentPayload } from "@/lib/dataset/assessmentTypes";
import type { DatasetLabel, UploadMetadata, VideoPolicy } from "@/lib/dataset/types";

const normalizeWord = (value: string) => value.trim().replace(/\s+/g, " ").normalize("NFC").toLocaleLowerCase("id");
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AllowedWordReturnTo = "/words" | "/recognize?mode=words";

function parseWordReturnTo(raw: string | null): AllowedWordReturnTo | null {
  if (raw === "/recognize?mode=words") return "/recognize?mode=words";
  if (raw === "/words") return "/words";
  return null;
}

function buildWordReturnWithContributed(
  returnTo: AllowedWordReturnTo,
  submittedId: string,
): string {
  const encoded = encodeURIComponent(submittedId);
  return returnTo === "/recognize?mode=words"
    ? `/recognize?mode=words&contributed=${encoded}`
    : `/words?contributed=${encoded}`;
}

function readInitialSearchContext() {
  if (typeof window === "undefined") {
    return { word: "", recognitionEventId: null as string | null, returnTo: null as AllowedWordReturnTo | null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawWord = params.get("word");
  const rawEventId = params.get("recognition_event_id")?.trim() ?? "";
  const rawReturnTo = params.get("returnTo");
  return {
    word: rawWord && rawWord.length <= 160 ? rawWord : "",
    recognitionEventId: UUID_PATTERN.test(rawEventId) ? rawEventId.toLowerCase() : null,
    returnTo: parseWordReturnTo(rawReturnTo),
  };
}

export default function ContributionRecorder() {
  const t = useTranslations("workspace.contributions");
  const router = useRouter();
  const locale = useLocale();
  const [initialContext] = useState(readInitialSearchContext);
  const [policy, setPolicy] = useState<VideoPolicy | null>(null);
  const [labels, setLabels] = useState<DatasetLabel[]>([]);
  const [word, setWord] = useState(() => initialContext.word);
  const recognitionEventId = initialContext.recognitionEventId;
  const returnToPath = initialContext.returnTo;
  const returnToWords = returnToPath !== null;
  const [loading, setLoading] = useState(true);
  const [policyMissing, setPolicyMissing] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [consent, setConsent] = useState(false);
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const [finalizingCheck, setFinalizingCheck] = useState(false);
  const [blankDarkBlocked, setBlankDarkBlocked] = useState(false);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const operation = useRef<{
    key: string;
    blob: Blob;
    proposal: string;
    version: string;
    sessionId: string;
    clientAssessment: ClientAssessmentPayload | null;
  } | null>(null);
  const preview = useRef<HTMLVideoElement>(null);
  const uploadAbort = useRef<AbortController | null>(null);
  const locked = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const approvedConsent = getDatasetConsent(policy);
  useEffect(() => { setConsent(false); }, [policy?.id, policy?.consent_version]);
  const capture = useDatasetRecorder(policy);
  const assessment = useContributionAssessment(
    capture.videoRef,
    capture.phase,
    capture.recording?.url ?? null,
    capture.facingMode ?? "user",
  );
  const isBlankDark = blankDarkBlocked || assessment.isBlankDark;
  const showSoftWarning =
    !isBlankDark &&
    capture.phase === "preview" &&
    assessment.assessment?.quality?.tier === "needs_review";
  const cleanWord = word.trim();
  const validWord = cleanWord.length > 0 && cleanWord.length <= 160 && !/[\u0000-\u001f\u007f]/.test(cleanWord);
  const catalogLabel = labels.find(item => normalizeWord(item.display_name) === normalizeWord(cleanWord));
  const proposal = catalogLabel ? { proposed_label_id: catalogLabel.id } : { proposed_label_text: cleanWord };
  const proposalKey = JSON.stringify({ ...proposal, recognitionEventId });
  const activeCamera = ["opening", "ready", "countdown", "recording"].includes(capture.phase);
  const frozen = busy || uncertain || submittedId !== null;
  const currentStep = frozen ? 3 : capture.recording ? 2 : activeCamera ? 1 : 0;
  const durationLabels = policy && {
    min: formatDuration(policy.min_duration_ms, locale, 3),
    max: formatDuration(policy.max_duration_ms, locale, 3),
  };
  const phaseMessages = { idle: "", opening: "phaseOpening", ready: "phaseReady", countdown: "phaseCountdown", recording: "recording", preview: "phasePreview" } as const;
  const phaseMessage = phaseMessages[capture.phase];
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setLoadError(null); setPolicyMissing(false);
    const [policyResult, labelResult] = await Promise.allSettled([datasetApi.policy(signal), datasetApi.labels(signal)]);
    if (signal?.aborted) return;
    if (policyResult.status === "fulfilled") setPolicy(policyResult.value);
    else {
      setPolicy(null);
      const error = policyResult.reason;
      if (error instanceof DatasetApiError && error.code === "video_policy_unavailable") setPolicyMissing(true);
      else setLoadError(error);
    }
    if (labelResult.status === "fulfilled") setLabels(labelResult.value.items);
    else { setLabels([]); setLoadError(labelResult.reason); }
    setLoading(false);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => { controller.abort(); uploadAbort.current?.abort(); };
  }, [load]);
  useEffect(() => {
    if (!busy && !uncertain) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy, uncertain]);

  async function send() {
    const recording = capture.recording;
    if (locked.current || submittedId !== null || !recording || !policy || !validWord || !consent || !approvedConsent || loadError != null || isBlankDark) return;
    locked.current = true;
    setBusy(true); setUploadError(null); setProgress(0);
    const controller = new AbortController();
    uploadAbort.current = controller;
    try {
      const sameOperation =
        operation.current &&
        operation.current.blob === recording.blob &&
        operation.current.proposal === proposalKey &&
        operation.current.version === approvedConsent.version;

      let clientAssessment: ClientAssessmentPayload | null;
      let sessionId: string;

      if (sameOperation && operation.current) {
        clientAssessment = operation.current.clientAssessment;
        sessionId = operation.current.sessionId;
      } else {
        let outcome = assessment.getResolvedOutcome();
        if (!outcome && assessment.analyzingPreview) {
          setFinalizingCheck(true);
          try {
            outcome = await assessment.awaitAssessment();
          } finally {
            if (!controller.signal.aborted) setFinalizingCheck(false);
          }
          if (controller.signal.aborted) return;
        }
        if (outcome?.isBlankDark) {
          setBlankDarkBlocked(true);
          return;
        }
        clientAssessment = outcome?.assessment ?? assessment.assessment ?? null;
        sessionId = assessment.recordingSessionId;
        operation.current = {
          key: crypto.randomUUID(),
          blob: recording.blob,
          proposal: proposalKey,
          version: approvedConsent.version,
          sessionId,
          clientAssessment,
        };
      }

      const metadata: UploadMetadata = {
        ...proposal,
        consent: true,
        consent_version: approvedConsent.version,
        ...(recognitionEventId ? { recognition_event_id: recognitionEventId } : {}),
        recording_session_id: sessionId,
        ...(clientAssessment ? { client_assessment: clientAssessment } : {}),
      };
      const result = await uploadContribution(recording.blob, metadata, operation.current.key, setProgress, controller.signal);
      setUncertain(false);
      setSubmittedId(result.contribution.id);
    } catch (error) {
      if (!controller.signal.aborted) {
        setUploadError(error);
        // An uncertain write freezes bytes, proposal, consent and key for safe reconciliation.
        setUncertain(!(error instanceof DatasetApiError) || ([0, 503].includes(error.status) || error.code === "upload_in_progress"));
      }
    } finally { if (!controller.signal.aborted) { setBusy(false); setFinalizingCheck(false); } locked.current = false; }
  }
  function openCamera() {
    operation.current = null; setUploadError(null); setBlankDarkBlocked(false); setConsent(false); void capture.openCamera();
  }
  function recordAnother() {
    operation.current = null;
    setSubmittedId(null);
    setUploadError(null);
    setBlankDarkBlocked(false);
    setUncertain(false);
    setProgress(0);
    setConsent(false);
    capture.close();
  }
  function replay() {
    if (preview.current) { preview.current.currentTime = 0; void preview.current.play().catch(() => undefined); }
  }
  return <div className="min-w-0 space-y-5">
    <PageHeader title={t("newTitle")} description={t("newDescription")} actions={
      <div className="flex flex-wrap items-center gap-2">
        {returnToPath && (
          <Button variant="outline" asChild>
            <Link href={returnToPath}>
              <ArrowLeft className="size-4" aria-hidden="true" />{t("backToWords")}
            </Link>
          </Button>
        )}
        <Button variant="outline" asChild>
          <Link href="/contributions">
            <FileVideo className="size-4" aria-hidden="true" />{t("title")}
          </Link>
        </Button>
      </div>
    } />
    <ol aria-label={t("stepsLabel")} className="grid grid-cols-4 gap-2">
      {["stepWord", "stepRecord", "stepReview", "stepSend"].map((key, index) => <li key={key}
        aria-current={index === currentStep ? "step" : undefined} className="flex min-w-0 flex-col items-center justify-center gap-1.5 text-center text-xs sm:flex-row sm:gap-2 sm:text-sm">
        <span className={"flex size-7 shrink-0 items-center justify-center rounded-full border " +
          (index === currentStep ? "border-cohere-primary bg-cohere-primary text-white dark:border-cohere-ink dark:bg-cohere-ink dark:text-cohere-canvas" : "border-cohere-hairline bg-cohere-stone text-cohere-body-muted")}>
          {index + 1}
        </span>
        <span className={index === currentStep ? "font-medium" : "text-cohere-body-muted"}>{t(key)}</span>
      </li>)}
    </ol>
    {loadError != null && <DatasetErrorNotice error={loadError} retry={() => void load()} />}
    {policyMissing && <div role="status" className="rounded-sm border border-cohere-hairline bg-cohere-stone p-5">
      <h2 className="font-medium">{t("policyMissingTitle")}</h2>
      <p className="mt-2 text-sm leading-6 text-cohere-body-muted">{t("policyMissingBody")}</p>
      <Button variant="outline" className="mt-3" onClick={() => void load()}>{t("retry")}</Button>
    </div>}
    {loading ? <DatasetLoading /> : <>
      {recognitionEventId && (
        <p role="status" className="rounded-sm border border-[var(--color-highlight-border)] bg-[var(--color-highlight-bg)] px-4 py-3 text-sm leading-5 text-[var(--color-text-on-highlight)]">
          {t("recognitionContextBanner")}
        </p>
      )}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12 lg:gap-6">
      <div className="min-w-0 space-y-3 lg:col-span-7">
        <details className="rounded-sm border border-cohere-hairline bg-cohere-stone/60 px-4 text-sm lg:hidden">
          <summary className="cursor-pointer font-medium">{t("guideTitle")}</summary>
          <div className="pb-4"><RecordingTips /></div>
        </details>
        <section className="rounded-sm border border-cohere-hairline bg-cohere-canvas px-4 py-2">
          <label htmlFor="contribution-word" className="block text-sm font-medium">{t("wordLabel")}</label>
          <input id="contribution-word" type="text" value={word} list="contribution-catalog" maxLength={160}
            autoComplete="off" disabled={activeCamera || Boolean(capture.recording) || frozen}
            aria-describedby="contribution-word-hint" placeholder={t("wordPlaceholder")}
            onChange={event => { setWord(event.target.value); setConsent(false); }}
            className="mt-2 w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus" />
          <datalist id="contribution-catalog">{labels.map(item => <option key={item.id} value={item.display_name} />)}</datalist>
          <p id="contribution-word-hint" className="mt-1 text-sm leading-5 text-cohere-body-muted">{t("wordHint")}</p>
          {validWord && <p role="status" className="mt-2 rounded-sm bg-cohere-stone px-3 py-2 text-sm leading-5">
            {t(catalogLabel ? "wordExisting" : "wordProposed")}
          </p>}
          {!labels.length && <p className="mt-2 text-sm leading-5 text-cohere-body-muted">{t("labelsEmpty")}</p>}
        </section>
        <section aria-label={t("cameraTitle")} className="min-w-0">
          <p role="status" className="sr-only">{phaseMessage && t(phaseMessage)}</p>
          <div className="overflow-hidden rounded-sm border border-white/10 bg-cohere-primary p-1.5 text-white">
            <div className="flex items-center justify-between px-2 py-1 text-xs text-white/80">
              <span className="flex items-center gap-2"><span aria-hidden="true" className={"size-1.5 rounded-full " + (activeCamera ? "bg-white" : "bg-white/30")} />{t("cameraTitle")}</span>
            </div>
            <div className="relative aspect-[4/3] overflow-hidden rounded-sm bg-black/25">
              <video ref={capture.videoRef} autoPlay muted playsInline aria-label={t("cameraTitle")}
                style={{ transform: capture.mirrored ? "scaleX(-1)" : "none" }}
                className={"h-full w-full object-contain " + (capture.recording ? "hidden" : "")} />
              {capture.recording && <video ref={preview} controls playsInline preload="metadata" src={capture.recording.url}
                style={{ transform: capture.mirrored ? "scaleX(-1)" : undefined }}
                aria-label={t("preview")} className="absolute inset-0 h-full w-full object-contain" />}
              {!activeCamera && !capture.recording && <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center">
                <p className="max-w-sm text-sm leading-6 text-white/60">{t(policy && validWord ? "cameraIdle" : "cameraBlocked")}</p>
                <Button variant="onDark" onClick={openCamera} disabled={!policy || !validWord || frozen || loadError != null}>
                  <Camera className="size-4" aria-hidden="true" />{t("openCamera")}
                </Button>
              </div>}
              {activeCamera && <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute left-3 top-3 size-4 border-l border-t border-white/40" />
                <div className="absolute bottom-3 right-3 size-4 border-b border-r border-white/40" />
                <div data-recording-guide className="absolute inset-x-[10%] inset-y-[12%] rounded-sm border border-[var(--cohere-pale-green)] bg-[var(--cohere-pale-green)]/10 shadow-[0_0_0_1px_rgba(255,255,255,0.25)] sm:inset-y-[8%]" />
              </div>}
              {capture.phase === "ready" && assessment.liveCue && (
                <div
                  role="status"
                  aria-live="polite"
                  className="pointer-events-none absolute inset-x-4 bottom-3 flex justify-center"
                >
                  <span className="rounded-full bg-black/75 px-3 py-1 text-xs text-white backdrop-blur-xs">
                    {t("assessment.liveCue." + assessment.liveCue)}
                  </span>
                </div>
              )}
              {capture.phase === "countdown" && <div aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/30 px-4 text-center text-white">
                <span className="font-mono text-8xl leading-none">{capture.countdown}</span>
                <span className="rounded-full bg-black/70 px-3 py-1 text-xs font-medium text-white/95">{t("countdownReadyHint")}</span>
              </div>}
              {capture.phase === "recording" && <div role="timer" aria-live="off" className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-black/70 px-3 py-2 font-mono text-xs text-white">
                <span aria-hidden="true" className="size-2 rounded-full bg-cohere-coral" />{t("recording")} {formatDuration(capture.elapsed, locale)}
              </div>}
            </div>
            {policy && durationLabels && <div className="space-y-2 px-3 py-3 text-sm">
              <p>{t("recordingDurationGuide", { ...durationLabels, countdown: policy.countdown_seconds ?? 0 })}</p>
              <progress aria-label={t("recordingDurationProgress")} max={policy.max_duration_ms}
                value={Math.min(policy.max_duration_ms, capture.recording?.durationMs ?? capture.elapsed)}
                aria-valuetext={formatDuration(capture.recording?.durationMs ?? capture.elapsed, locale)}
                className="h-2 w-full accent-white" />
              <div className="flex flex-wrap justify-between gap-2 text-xs text-white/80">
                <span>{formatDuration(0, locale)}</span><span>{t("recordingMin", durationLabels)}</span><span>{t("recordingMax", durationLabels)}</span>
              </div>
              <p aria-live="polite">{capture.phase === "recording" && !capture.canStop
                ? t("recordingWaitMin", durationLabels)
                : t("recordingAutoStop", durationLabels)}</p>
              {policy.recommended_duration_ms != null &&
                <p className="text-white/80">{t("recordingRecommended", { duration: formatDuration(policy.recommended_duration_ms, locale) })}</p>}
              {!!policy.min_size_bytes && <p className="text-white/80">{t("minimumFileSize", { value: formatFileSize(policy.min_size_bytes, locale) })}</p>}
              {policy.recording_width && policy.recording_height && policy.recording_fps &&
                <p className="text-white/80">{t("recordingTarget", { width: policy.recording_width, height: policy.recording_height, fps: policy.recording_fps })}</p>}
            </div>}
            <fieldset disabled={frozen || !["idle", "ready"].includes(capture.phase)}
              aria-describedby="contribution-mirror-hint" className="space-y-2 px-2 py-3 text-xs disabled:opacity-60">
              <legend className="pt-3 font-medium">{t("videoOrientation")}</legend>
              <div className="flex flex-wrap gap-4">
                <label className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="contribution-mirror" checked={!capture.mirrored}
                    onChange={() => capture.setMirrored(false)} className="size-4 accent-white" />{t("noMirror")}
                </label>
                <label className="flex min-h-11 items-center gap-2">
                  <input type="radio" name="contribution-mirror" checked={capture.mirrored}
                    onChange={() => capture.setMirrored(true)} className="size-4 accent-white" />{t("mirror")}
                </label>
              </div>
              <p id="contribution-mirror-hint" className="leading-5 text-white/60">{t("mirrorHint")}</p>
            </fieldset>
            {activeCamera && <div className="flex flex-wrap gap-2 p-2">
              {capture.phase === "ready" && <Button variant="onDark" className="flex-1" onClick={capture.start}><Circle className="size-4" />{t("start")}</Button>}
              {capture.phase === "recording" && <Button variant="destructive" className="flex-1" disabled={!capture.canStop} onClick={capture.stop}><Square className="size-4" />{t("stop")}</Button>}
              {activeCamera && capture.phase !== "recording" && <Button variant="outlineOnDark" onClick={capture.close}>{t("closeCamera")}</Button>}
            </div>}
          </div>
          {capture.error && <div className="mt-3">{capture.error === "tooLarge" || capture.error === "emptyVideo" ?
            <VideoSizeError empty={capture.error === "emptyVideo"} sizeBytes={capture.errorSizeBytes ?? undefined} maxSizeBytes={policy?.max_size_bytes} /> :
            <div role="alert" className="dataset-error space-y-1 p-3 text-sm">
              <p>{t("captureErrors." + capture.error)}</p>
              {capture.error === "tooSmall" && capture.errorSizeBytes != null && <p>{t("fileSizeActual", { size: formatFileSize(capture.errorSizeBytes, locale) })}</p>}
              {capture.error === "tooSmall" && !!policy?.min_size_bytes && <p>{t("minimumFileSize", { value: formatFileSize(policy.min_size_bytes, locale) })}</p>}
            </div>}</div>}
        </section>
        <section aria-label={t("consentTitle")} className="space-y-3">
          {approvedConsent ? <>
            <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm leading-5">
              <input type="checkbox" checked={consent} disabled={frozen} className="mt-0.5 size-4 shrink-0 accent-cohere-primary"
                onChange={event => setConsent(event.target.checked)} />{t("consent", { version: approvedConsent.version })}
            </label>
            <details className="rounded-sm border border-cohere-hairline px-3 text-sm">
              <summary className="cursor-pointer font-medium">{t("consentTitle")}</summary>
              <p className="pb-3 whitespace-pre-line leading-6 text-cohere-body-muted">{approvedConsent.text}</p>
            </details>
          </> : <p role="status" className="text-sm leading-6 text-cohere-body-muted">{t("consentUnavailable")}</p>}
          {isBlankDark && capture.recording && (
            <div role="alert" className="dataset-error flex items-start gap-2.5 rounded-sm border p-3 text-sm leading-5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{t("assessment.blankDarkAlert")}</p>
            </div>
          )}
          {showSoftWarning && capture.recording && (
            <div role="status" className="flex items-start gap-2.5 rounded-sm border border-amber-600/40 bg-amber-500/10 p-3 text-sm leading-5 text-amber-950 dark:text-amber-100">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{t("assessment.previewSoftWarning")}</p>
            </div>
          )}
          {uploadError != null && <DatasetErrorNotice error={uploadError} maxSizeBytes={policy?.max_size_bytes} minSizeBytes={policy?.min_size_bytes} />}
          {uncertain && <p className="text-sm leading-6">{t("uncertain")}</p>}
          {busy && <div role="status" className="space-y-2">
            <p className="text-sm">{finalizingCheck ? t("assessment.finalizingCheck") : t(progress < 100 ? "uploading" : "validating", { progress })}</p>
            <progress aria-label={t("uploadProgress")} max={100} value={progress} className="h-2 w-full accent-cohere-primary" />
          </div>}
          <div className="dataset-actions grid gap-2 sm:grid-cols-3">
            <Button variant="outline" onClick={openCamera} disabled={!capture.recording || frozen || !policy || loadError != null}><RotateCcw className="size-4" />{t("retake")}</Button>
            <Button variant="outline" onClick={replay} disabled={!capture.recording || frozen}><Play className="size-4" />{t("replay")}</Button>
            <Button onClick={() => void send()} isLoading={busy} disabled={submittedId !== null || !capture.recording || !policy || !validWord || !consent || !approvedConsent || loadError != null || isBlankDark}>
              <Send className="size-4" />{t(uploadError ? "retryUpload" : "upload")}
            </Button>
          </div>
          <p className="flex items-start gap-2 rounded-sm border border-cohere-hairline bg-cohere-stone p-3 text-sm leading-5 text-cohere-body-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{t("submissionNote")}
          </p>
        </section>
        <details className="rounded-sm border border-cohere-hairline px-3 text-sm">
          <summary className="cursor-pointer text-cohere-body-muted">{t("recordingSettings")}</summary>
          <div className="space-y-1 pb-3 leading-5 text-cohere-body-muted">
            {policy && <><p>{t("policy", { version: policy.version })}</p>
              <p>{t("durationRange", { min: policy.min_duration_ms / 1000, max: policy.max_duration_ms / 1000 })}</p>
              <p>{t("resolutionRange", { min: policy.min_short_side_px, max: policy.max_long_side_px })}</p>
              <p>{t("sizeLimit", { value: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(policy.max_size_bytes / 1048576) })}</p></>}
            <p>{t("sourceNote")}</p>
            <p>{policy?.min_size_bytes ? t("minimumFileSize", { value: formatFileSize(policy.min_size_bytes, locale) }) : t("noMinimumFileSize")}</p>
          </div>
        </details>
      </div>
      <ContributionGuide />
    </div></>}
    {submittedId !== null && (
      <DatasetReviewDialog
        confirmLabel={returnToWords ? t("reviewConfirmWords") : undefined}
        secondaryLabel={returnToWords ? undefined : t("reviewRecordAnother")}
        onSecondaryAction={returnToWords ? undefined : recordAnother}
        onConfirm={() =>
          router.push(
            returnToPath
              ? buildWordReturnWithContributed(returnToPath, submittedId)
              : "/contributions?submitted=" + encodeURIComponent(submittedId),
          )
        }
      />
    )}
  </div>;
}
