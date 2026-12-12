"use client";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Link } from "@/i18n/navigation";
import { datasetApi } from "@/lib/dataset/api";
import type { ReviewInfo } from "@/lib/dataset/types";

function DatasetReviewDetails() {
  const t = useTranslations("workspace.contributions");
  const [info, setInfo] = useState<ReviewInfo | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    datasetApi.reviewInfo(controller.signal).then(value => { if (!controller.signal.aborted) setInfo(value); })
      .catch(() => { if (!controller.signal.aborted) setInfo(null); });
    return () => controller.abort();
  }, []);
  const days = info?.target_days ?? info?.target_business_days;
  return <>
    <p>{t("reviewStages")}</p>
    <p>{info?.available && days ? t("reviewTarget", { days }) :
      t(info ? "reviewNotReady" : "reviewTimingUnknown")}</p>
    <p>{t("reviewWhere")}</p>
    {info?.can_review && <Link href="/curator" className="inline-flex min-h-10 items-center underline underline-offset-4">{t("curationTitle")}</Link>}
  </>;
}

export default function DatasetReviewNotice({ collapsible = false }: { collapsible?: boolean }) {
  const t = useTranslations("workspace.contributions");
  if (collapsible) return <details className="my-3 rounded-sm border border-cohere-hairline bg-cohere-stone/40 px-4 text-sm">
    <summary className="cursor-pointer font-medium">{t("reviewTimingTitle")}</summary>
    <div className="space-y-2 pb-4 leading-6 text-cohere-body-muted"><DatasetReviewDetails /></div>
  </details>;
  return <aside aria-label={t("reviewTimingTitle")} className="my-4 space-y-2 rounded-sm border border-cohere-hairline bg-cohere-stone p-4 text-xs leading-5">
    <h2 className="font-medium">{t("reviewTimingTitle")}</h2>
    <DatasetReviewDetails />
  </aside>;
}

export function DatasetReviewDialog({
  onConfirm,
  confirmLabel,
  onSecondaryAction,
  secondaryLabel,
}: {
  onConfirm: () => void;
  confirmLabel?: string;
  onSecondaryAction?: () => void;
  secondaryLabel?: string;
}) {
  const t = useTranslations("workspace.contributions");
  return <Dialog open>
    <DialogContent showCloseButton={false} className="dataset-dialog dataset-surface dataset-workflow max-h-[calc(100dvh-2rem)] overflow-y-auto"
      onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
      <DialogHeader>
        <DialogTitle>{t("reviewTimingTitle")}</DialogTitle>
      </DialogHeader>
      <DialogDescription asChild>
        <div className="space-y-3 text-sm leading-6 text-cohere-body-muted"><DatasetReviewDetails /></div>
      </DialogDescription>
      <DialogFooter className="gap-2">
        {onSecondaryAction && secondaryLabel && (
          <Button type="button" variant="outline" onClick={onSecondaryAction}>{secondaryLabel}</Button>
        )}
        <Button type="button" onClick={onConfirm}>{confirmLabel ?? t("reviewConfirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
