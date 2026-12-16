"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Activity,
  Cpu,
  Download,
  Eye,
  FlaskConical,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { ExtractorDelegatePreference } from "@/lib/words/extractorConfig";
import type { WordConfigResponse, WordPredictionResponse } from "@/lib/words/wordApi";
import type { WordStreamSnapshot } from "@/lib/words/wordStreamController";

export interface WordDiagnosticsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: WordConfigResponse | null;
  runtimeKind: "worker" | "main" | null;
  cameraActive: boolean;
  snapshot: WordStreamSnapshot;
  latestPrediction: WordPredictionResponse | null;
  delegatePreference?: ExtractorDelegatePreference;
  onChangeDelegatePreference?: (value: ExtractorDelegatePreference) => void;
  showLandmarks: boolean;
  onToggleLandmarks: (value: boolean) => void;
  showScanline: boolean;
  onToggleScanline: (value: boolean) => void;
  onExportBenchmark?: () => void;
  onOpenEvalLab?: () => void;
}

function TelemetryRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3 py-2 text-xs">
      <span className="text-white/75">{label}</span>
      <span
        className={cn(
          "font-mono tabular-nums",
          highlight ? "text-[#b8f5cf]" : "text-white/95",
        )}
      >
        {value}
      </span>
    </div>
  );
}

export default function WordDiagnosticsDrawer({
  open,
  onOpenChange,
  config,
  runtimeKind,
  cameraActive,
  snapshot,
  latestPrediction,
  delegatePreference = "auto",
  onChangeDelegatePreference,
  showLandmarks,
  onToggleLandmarks,
  showScanline,
  onToggleScanline,
  onExportBenchmark,
  onOpenEvalLab,
}: WordDiagnosticsDrawerProps) {
  const locale = useLocale();
  const t = useTranslations("workspace.words");

  const twoDecimalFormatter = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [locale],
  );

  const oneDecimalFormatter = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      }),
    [locale],
  );

  const integerFormatter = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    [locale],
  );

  const samplingHz =
    typeof config?.preprocess?.sampling_hz === "number"
      ? `${config.preprocess.sampling_hz} Hz`
      : "15 Hz";

  const inferenceRuntimeLabel =
    config?.inference_device === "browser-onnx"
      ? t("runtimeBrowserOnnx")
      : config?.inference_device
        ? config.inference_device.toUpperCase()
        : "—";

  const extractorLabel =
    runtimeKind === "worker"
      ? t("workerBadge")
      : runtimeKind === "main"
        ? t("mainThreadBadge")
        : t("diagnosticsIdle");

  const delegateValue = snapshot.metrics.extractorDelegate;
  const poseStrideValue = snapshot.metrics.extractorPoseStride;
  const resolutionValue = snapshot.metrics.extractorInputResolution;
  const fallbackReason = snapshot.metrics.delegateFallbackReason;
  const delegateStrideLabel = delegateValue
    ? `${delegateValue}${typeof poseStrideValue === "number" ? ` · stride ${poseStrideValue}` : ""}${resolutionValue ? ` · ${resolutionValue}` : ""}${fallbackReason ? ` (${fallbackReason})` : ""}`
    : "—";

  const webglRendererRaw = snapshot.metrics.webglRenderer;
  const webglRendererLabel = webglRendererRaw
    ? webglRendererRaw.length > 34
      ? `${webglRendererRaw.slice(0, 34)}…`
      : webglRendererRaw
    : "—";

  const velocityLabel =
    cameraActive && typeof snapshot.metrics.lastVelocity === "number"
      ? `${twoDecimalFormatter.format(snapshot.metrics.lastVelocity)} /s · ${Math.round((snapshot.metrics.quietProgress ?? 0) * 100)}%`
      : "—";

  const endpointWaitLabel =
    typeof snapshot.metrics.lastEndpointWaitMs === "number"
      ? `${oneDecimalFormatter.format(snapshot.metrics.lastEndpointWaitMs)} ms${snapshot.metrics.lastCommitReason ? ` (${snapshot.metrics.lastCommitReason})` : ""}`
      : "—";

  const preprocessMsDisplay =
    typeof snapshot.metrics.lastPreprocessMs === "number"
      ? snapshot.metrics.lastPreprocessMs
      : latestPrediction && typeof latestPrediction.preprocess_ms === "number"
        ? latestPrediction.preprocess_ms
        : null;
  const onnxMsDisplay =
    typeof snapshot.metrics.lastOnnxMs === "number"
      ? snapshot.metrics.lastOnnxMs
      : latestPrediction
        ? latestPrediction.inference_ms
        : null;
  const preprocessOnnxLabel =
    preprocessMsDisplay !== null && onnxMsDisplay !== null
      ? `${twoDecimalFormatter.format(preprocessMsDisplay)} / ${twoDecimalFormatter.format(onnxMsDisplay)} ms`
      : onnxMsDisplay !== null
        ? `— / ${twoDecimalFormatter.format(onnxMsDisplay)} ms`
        : "—";

  const isValidated = config?.release_stage === "validated";

  const lastRawScoreLabel = (() => {
    if (!latestPrediction) return "—";
    const confStr =
      typeof latestPrediction.confidence === "number" && Number.isFinite(latestPrediction.confidence)
        ? `${oneDecimalFormatter.format(latestPrediction.confidence * 100)}%`
        : "—";
    const energyStr =
      typeof latestPrediction.energy === "number" && Number.isFinite(latestPrediction.energy)
        ? twoDecimalFormatter.format(latestPrediction.energy)
        : "—";
    return `${confStr} · E ${energyStr}`;
  })();

  const delegateOptions: ReadonlyArray<{ value: ExtractorDelegatePreference; label: string }> = [
    { value: "auto", label: t("diagnosticsDelegateAuto") },
    { value: "CPU", label: t("diagnosticsDelegateCpu") },
    { value: "GPU", label: t("diagnosticsDelegateGpu") },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-0 right-0 left-auto flex h-dvh max-h-dvh w-[min(100vw,400px)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-y-0 border-r-0 border-l border-white/10 bg-[#17171c] p-0 text-white shadow-none [&_[data-slot=dialog-close]]:text-white/70 [&_[data-slot=dialog-close]]:hover:text-white"
        aria-label={t("diagnosticsTitle")}
      >
        <DialogHeader className="shrink-0 border-b border-white/10 px-5 py-5 pr-12 text-left">
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
            <SlidersHorizontal className="size-3.5 text-[#ff8a70]" aria-hidden="true" />
            <span>{t("diagnosticsEyebrow")}</span>
          </div>
          <DialogTitle className="mt-1 font-display text-lg text-white">
            {t("diagnosticsTitle")}
          </DialogTitle>
          <DialogDescription className="text-xs text-white/75">
            {t("diagnosticsSubtitle")}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 py-5">
          {/* Visual Overlay Toggles */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
              <Eye className="size-3" aria-hidden="true" />
              <span>{t("diagnosticsVisualSection")}</span>
            </div>
            <div className="divide-y divide-white/10 rounded-[12px] border border-white/10 bg-white/[0.03] px-3.5">
              <div className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white">
                    {t("diagnosticsToggleLandmarks")}
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/75">
                    {t("diagnosticsToggleLandmarksHelp")}
                  </p>
                </div>
                <Switch
                  checked={showLandmarks}
                  onCheckedChange={onToggleLandmarks}
                  aria-label={t("diagnosticsToggleLandmarks")}
                  className="data-[state=checked]:bg-[#003c33] data-[state=unchecked]:bg-white/15"
                />
              </div>

              <div className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-white">
                    <ScanLine className="size-3.5 text-white/75" aria-hidden="true" />
                    {t("diagnosticsToggleScanline")}
                  </p>
                  <p className="mt-0.5 text-[11px] text-white/75">
                    {t("diagnosticsToggleScanlineHelp")}
                  </p>
                </div>
                <Switch
                  checked={showScanline}
                  onCheckedChange={onToggleScanline}
                  aria-label={t("diagnosticsToggleScanline")}
                  className="data-[state=checked]:bg-[#003c33] data-[state=unchecked]:bg-white/15"
                />
              </div>
            </div>
          </section>

          {/* Model & Runtime Telemetry */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
              <Cpu className="size-3" aria-hidden="true" />
              <span>{t("diagnosticsRuntimeSection")}</span>
            </div>
            <div className="divide-y divide-white/10 rounded-[12px] border border-white/10 bg-white/[0.03] px-3.5">
              <TelemetryRow
                label={t("diagnosticsModelVersion")}
                value={config?.model_version ?? "—"}
                highlight={Boolean(config?.ready)}
              />
              <TelemetryRow
                label={t("diagnosticsArchitecture")}
                value={config?.architecture?.toUpperCase() ?? "—"}
              />
              <TelemetryRow
                label={t("diagnosticsFeatureContract")}
                value={config?.feature_version ?? "—"}
              />
              <TelemetryRow
                label={t("diagnosticsInferenceRuntime")}
                value={inferenceRuntimeLabel}
              />
              <TelemetryRow
                label={t("diagnosticsExtractorRuntime")}
                value={extractorLabel}
              />
              <TelemetryRow
                label={t("diagnosticsDelegateStride")}
                value={delegateStrideLabel}
                highlight={delegateValue === "GPU"}
              />
              {onChangeDelegatePreference && (
                <div className="flex items-center justify-between gap-3 py-2 text-xs">
                  <span className="text-white/75">{t("diagnosticsDelegateOverride")}</span>
                  <div
                    role="group"
                    aria-label={t("diagnosticsDelegateOverride")}
                    className="inline-flex rounded-full border border-white/15 bg-black/30 p-0.5"
                  >
                    {delegateOptions.map((opt) => {
                      const active = delegatePreference === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onChangeDelegatePreference(opt.value)}
                          className={cn(
                            "rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.04em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60",
                            active
                              ? "bg-[#003c33] text-[#edfce9]"
                              : "text-white/70 hover:text-white",
                          )}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {webglRendererRaw && (
                <TelemetryRow
                  label={t("diagnosticsWebglRenderer")}
                  value={webglRendererLabel}
                />
              )}
              <TelemetryRow
                label={t("diagnosticsSampling")}
                value={t("diagnosticsSamplingValue", { samplingHz })}
              />
            </div>
          </section>

          {/* OOD Calibration & Policy */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
                <ShieldCheck className="size-3" aria-hidden="true" />
                <span>{t("diagnosticsPolicySection")}</span>
              </div>
              {config && (
                <span
                  className={cn(
                    "rounded-full px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.03em]",
                    isValidated
                      ? "bg-[#003c33] text-[#edfce9]"
                      : "bg-white/10 text-[#ffad9b]",
                  )}
                >
                  {t(isValidated ? "policyValidated" : "policyExperimental")}
                </span>
              )}
            </div>
            <div className="divide-y divide-white/10 rounded-[12px] border border-white/10 bg-white/[0.03] px-3.5">
              <TelemetryRow
                label={t("diagnosticsThreshold")}
                value={
                  typeof config?.policy?.threshold === "number"
                    ? `${Math.round(config.policy.threshold * 100)}%`
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsTemperature")}
                value={
                  typeof config?.policy?.temperature === "number"
                    ? twoDecimalFormatter.format(config.policy.temperature)
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsEnergyThreshold")}
                value={
                  typeof config?.policy?.energy_threshold === "number"
                    ? twoDecimalFormatter.format(config.policy.energy_threshold)
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsLastScore")}
                value={lastRawScoreLabel}
                highlight={latestPrediction?.decision === "RECOGNIZED"}
              />
            </div>
          </section>

          {/* Live Stream Metrics */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
              <Activity className="size-3" aria-hidden="true" />
              <span>{t("diagnosticsLiveSection")}</span>
            </div>
            <div className="divide-y divide-white/10 rounded-[12px] border border-white/10 bg-white/[0.03] px-3.5">
              <TelemetryRow
                label={t("diagnosticsStreamState")}
                value={
                  cameraActive
                    ? snapshot.isPredicting
                      ? "PREDICTING"
                      : snapshot.segmenterState
                    : "STANDBY"
                }
                highlight={cameraActive}
              />
              <TelemetryRow
                label={t("diagnosticsVelocityQuiet")}
                value={velocityLabel}
                highlight={Boolean(snapshot.isHoldingQuiet)}
              />
              <TelemetryRow
                label={t("diagnosticsSampledFrames")}
                value={integerFormatter.format(snapshot.metrics.sampledFrames)}
              />
              <TelemetryRow
                label={t("diagnosticsDroppedFrames")}
                value={integerFormatter.format(snapshot.metrics.droppedWhileExtracting)}
              />
              <TelemetryRow
                label={t("diagnosticsActualFps")}
                value={
                  typeof snapshot.metrics.extractFps === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.extractFps)} fps`
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsBitmapIpcP50P95")}
                value={
                  typeof snapshot.metrics.bitmapIpcMsP50 === "number" &&
                  typeof snapshot.metrics.bitmapIpcMsP95 === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.bitmapIpcMsP50)} / ${oneDecimalFormatter.format(snapshot.metrics.bitmapIpcMsP95)} ms`
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsExtractP50P95")}
                value={
                  typeof snapshot.metrics.extractMsP50 === "number" &&
                  typeof snapshot.metrics.extractMsP95 === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.extractMsP50)} / ${oneDecimalFormatter.format(snapshot.metrics.extractMsP95)} ms`
                    : typeof snapshot.metrics.extractMsP95 === "number"
                      ? `— / ${oneDecimalFormatter.format(snapshot.metrics.extractMsP95)} ms`
                      : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsEndpointWait")}
                value={endpointWaitLabel}
              />
              <TelemetryRow
                label={t("diagnosticsPreprocessOnnx")}
                value={preprocessOnnxLabel}
              />
              <TelemetryRow
                label={t("diagnosticsE2eLatency")}
                value={
                  typeof snapshot.metrics.lastE2eMs === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.lastE2eMs)} ms`
                    : "—"
                }
                highlight={
                  typeof snapshot.metrics.lastE2eMs === "number" &&
                  snapshot.metrics.lastE2eMs <= 1000
                }
              />
              <TelemetryRow
                label={t("diagnosticsE2eP50P95")}
                value={
                  typeof snapshot.metrics.e2eMsP50 === "number" &&
                  typeof snapshot.metrics.e2eMsP95 === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.e2eMsP50)} / ${oneDecimalFormatter.format(snapshot.metrics.e2eMsP95)} ms`
                    : "—"
                }
              />
              <TelemetryRow
                label={t("diagnosticsColdStart")}
                value={
                  typeof snapshot.metrics.coldStartMs === "number"
                    ? `${oneDecimalFormatter.format(snapshot.metrics.coldStartMs)} ms`
                    : "—"
                }
              />
            </div>
          </section>

          {/* Benchmark & AI Evaluation Lab Actions */}
          {(onExportBenchmark || onOpenEvalLab) && (
            <section className="space-y-2.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.06em] text-white/75">
                <FlaskConical className="size-3" aria-hidden="true" />
                <span>{t("diagnosticsBenchmarkSection")}</span>
              </div>
              <div className="space-y-2.5 rounded-[12px] border border-white/10 bg-white/[0.03] p-3.5">
                {onExportBenchmark && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onExportBenchmark}
                    className="w-full justify-center gap-2 border border-white/25 bg-[#24242b] text-white hover:bg-[#30303a] hover:text-white"
                  >
                    <Download className="size-3.5" aria-hidden="true" />
                    <span>{t("diagnosticsExportBenchmark")}</span>
                  </Button>
                )}
                {onOpenEvalLab && (
                  <div className="space-y-1.5">
                    <Button
                      type="button"
                      size="sm"
                      onClick={onOpenEvalLab}
                      className="w-full justify-center gap-2 bg-[#003c33] text-[#edfce9] hover:bg-[#005246]"
                    >
                      <FlaskConical className="size-3.5" aria-hidden="true" />
                      <span>{t("diagnosticsOpenEvalLab")}</span>
                    </Button>
                    <p className="text-[11px] leading-relaxed text-white/70">
                      {t("diagnosticsOpenEvalLabHelp")}
                    </p>
                  </div>
                )}
              </div>
            </section>
          )}

          <p className="rounded-[10px] border border-white/10 bg-white/[0.02] p-3 text-[11px] leading-relaxed text-white/75">
            {t("mirrorNote")}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
