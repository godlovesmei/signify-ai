"use client";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Archive, CheckCircle2, Clock3, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Link } from "@/i18n/navigation";
import { DatasetApiError, datasetErrorKey } from "@/lib/dataset/api";
import { formatFileSize } from "@/lib/dataset/format";
import type { Contribution, PreprocessingStatusValue, RawRetentionState } from "@/lib/dataset/types";

export { formatFileSize } from "@/lib/dataset/format";
export function VideoSizeError({ empty, sizeBytes, maxSizeBytes }: { empty: boolean; sizeBytes?: number; maxSizeBytes?: number }) {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  return <div role="alert" className="dataset-error rounded-sm border p-4 text-sm leading-6">
    <p className="font-medium">{t(empty ? "sizeEmptyTitle" : "sizeLargeTitle")}</p>
    <p className="mt-1">{t(empty ? "sizeEmptyBody" : "sizeLargeBody")}</p>
    {sizeBytes !== undefined && <p>{t("fileSizeActual", { size: formatFileSize(sizeBytes, locale) })}</p>}
    {maxSizeBytes !== undefined && <p>{t("sizeLimit", { value: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(maxSizeBytes / 1048576) })}</p>}
  </div>;
}
export function ContributionReviewFeedback({ contribution, catalogWord, compact = false }: { contribution: Contribution; catalogWord?: string; compact?: boolean }) {
  const t = useTranslations("workspace.contributions");
  if (contribution.status !== "REJECTED") return null;
  const word = contribution.proposed_label_text?.trim() || catalogWord;
  return <div className="mt-3 space-y-2 dataset-error rounded-sm border p-3 text-sm leading-6">
    <p className="font-medium">{t("rejection")}</p>
    <p className="whitespace-pre-wrap break-words">{contribution.rejection_reason?.trim() || t("reasonUnavailable")}</p>
    {!compact && <><p className="text-xs">{t("rejectionNextStep")}</p>
      <Link href={"/contributions/new" + (word ? "?word=" + encodeURIComponent(word) : "")}
        className="inline-flex min-h-10 items-center underline underline-offset-4">{t("recordCorrection")}</Link></>}
  </div>;
}

export function DatasetLoading() {
  const t = useTranslations("workspace.contributions");
  return <div role="status" className="flex min-h-48 items-center justify-center gap-3">
    <Loader2 className="size-5 animate-spin" aria-hidden="true" />{t("loading")}
  </div>;
}
export function DatasetErrorNotice({ error, retry, maxSizeBytes, minSizeBytes }: { error: unknown; retry?: () => void; maxSizeBytes?: number; minSizeBytes?: number }) {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  const key = datasetErrorKey(error);
  if (key === "tooLarge" || key === "emptyVideo") return <VideoSizeError empty={key === "emptyVideo"}
    sizeBytes={error instanceof DatasetApiError ? error.details?.size_bytes : undefined}
    maxSizeBytes={(error instanceof DatasetApiError ? error.details?.max_size_bytes : undefined) ?? maxSizeBytes} />;
  const actualSize = error instanceof DatasetApiError ? error.details?.size_bytes : undefined;
  const requiredMinSize = (error instanceof DatasetApiError ? error.details?.min_size_bytes : undefined) ?? minSizeBytes;
  const maxItems = error instanceof DatasetApiError ? error.details?.max_items : undefined;
  return <div role="alert" className="rounded-xl border border-cohere-hairline bg-cohere-stone p-5">
    <p className="text-sm leading-6">
      {key === "invalidExport" ? t("errors.invalidExport", { max: maxItems ?? 50 }) : t("errors." + key)}
    </p>
    {key === "tooSmall" && actualSize !== undefined && <p className="mt-1 text-sm leading-6">{t("fileSizeActual", { size: formatFileSize(actualSize, locale) })}</p>}
    {key === "tooSmall" && requiredMinSize !== undefined && requiredMinSize > 0 && <p className="text-sm leading-6">{t("minimumFileSize", { value: formatFileSize(requiredMinSize, locale) })}</p>}
    {retry && <Button variant="outline" className="mt-3" onClick={retry}>{t("retry")}</Button>}
  </div>;
}
export function ContributionStatus({ status }: { status: "PENDING" | "APPROVED" | "REJECTED" }) {
  const t = useTranslations("workspace.contributions");
  const Icon = status === "APPROVED" ? CheckCircle2 : status === "REJECTED" ? XCircle : Clock3;
  return <span data-dataset-tone={status} className="inline-flex max-w-full items-center gap-1.5 whitespace-normal rounded-full px-2.5 py-1 text-xs">
    <Icon aria-hidden="true" className="size-3.5 shrink-0" /><span>{t("status." + status)}</span>
  </span>;
}

export function PreprocessingStatusBadge({ status }: { status?: PreprocessingStatusValue | null }) {
  const t = useTranslations("workspace.contributions");
  const key = status ?? "NOT_STARTED";
  const Icon = key === "READY" ? CheckCircle2 : key === "FAILED" ? XCircle : key === "PROCESSING" ? Loader2 : Clock3;
  const tone = key === "READY" ? "APPROVED" : key === "FAILED" ? "REJECTED" : "PENDING";
  return <span data-dataset-tone={tone} className="inline-flex max-w-full items-center gap-1.5 whitespace-normal rounded-full px-2.5 py-1 text-xs">
    <Icon aria-hidden="true" className={"size-3.5 shrink-0" + (key === "PROCESSING" ? " animate-spin" : "")} />
    <span>{t("preprocessingStatus." + key)}</span>
  </span>;
}

export function ReviewSlaBadge({ contribution }: { contribution: Contribution }) {
  const t = useTranslations("workspace.contributions");
  if (contribution.status !== "PENDING") return null;
  if (contribution.is_review_overdue) {
    return <span role="status" className="inline-flex items-center gap-1 rounded-full border border-amber-600/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-900 dark:text-amber-200">
      <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{t("slaOverdueBadge", { days: contribution.review_overdue_days || 1 })}</span>
    </span>;
  }
  if (!contribution.review_due_at) return null;
  return <span className="inline-flex items-center gap-1 rounded-full border border-cohere-hairline bg-cohere-stone/60 px-2.5 py-0.5 text-xs text-cohere-body-muted">
    <Clock3 aria-hidden="true" className="size-3 shrink-0" />
    <span>{t("slaWithinTarget")}</span>
  </span>;
}

export function RawRetentionBadge({ state }: { state?: RawRetentionState }) {
  const t = useTranslations("workspace.contributions");
  const key = state ?? "RETAINED";
  return <span className="inline-flex items-center gap-1 rounded-full border border-cohere-hairline bg-cohere-stone/60 px-2.5 py-0.5 text-xs text-cohere-body-muted">
    <Archive aria-hidden="true" className="size-3 shrink-0" />
    <span>{t("rawRetention." + key)}</span>
  </span>;
}
export function BackToContributions() {
  const t = useTranslations("workspace.contributions");
  return <Link href="/contributions" className="mb-5 inline-flex min-h-10 items-center text-sm underline underline-offset-4">{t("back")}</Link>;
}
