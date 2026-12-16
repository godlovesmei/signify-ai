"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, Check, Pencil, Search, ShieldCheck, Video, X } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  ContributionStatus, DatasetErrorNotice, DatasetLoading,
  PreprocessingStatusBadge, ReviewSlaBadge,
} from "./DatasetFeedback";
import ContributionAssessmentBadges, { QualityTierBadge } from "./ContributionAssessmentBadges";
import DatasetSummary from "./DatasetSummary";
import PrivateContributionVideo from "./PrivateContributionVideo";
import { DatasetApiError, datasetApi } from "@/lib/dataset/api";
import { formatDuration, formatFileSize } from "@/lib/dataset/format";
import { CONTRIBUTIONS_PAGE_SIZE } from "@/lib/dataset/types";
import { useDatasetLiveUpdates } from '@/hooks/useDatasetLiveUpdates';
import type { Contribution, ContributionCollectionPage, ContributionSummary, DatasetLabel, ReviewInput, ReviewSlaSummary } from "@/lib/dataset/types";

function ReviewForm({ row, word, labels, disabled, submit, isRereview = false, onCancel }: {
  row: Contribution; word: string; labels: DatasetLabel[]; disabled: boolean; submit: (input: ReviewInput) => void;
  isRereview?: boolean; onCancel?: () => void;
}) {
  const t = useTranslations("workspace.contributions");
  const [reason, setReason] = useState("");
  const [label, setLabel] = useState(isRereview ? (row.final_label_id || "") : "");
  const [newWord, setNewWord] = useState(row.proposed_label_text || "");
  const [confirming, setConfirming] = useState(false);
  const previousStep = useRef(false);
  const confirmTitle = useRef<HTMLHeadingElement>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (previousStep.current === confirming) return;
    previousStep.current = confirming;
    (confirming ? confirmTitle.current : reasonInput.current)?.focus();
  }, [confirming]);
  const unchangedFinalLabel = isRereview && row.status === "APPROVED" && label !== "__new__" && label === (row.final_label_id || "");
  const approve = Boolean(label) && (label !== "__new__" || Boolean(newWord.trim())) && !unchangedFinalLabel;
  if (confirming) return <section aria-labelledby="reject-confirm-title" className="space-y-4">
    <h3 id="reject-confirm-title" ref={confirmTitle} tabIndex={-1} className="text-lg">{t("rejectConfirmTitle", { word })}</h3>
    <p className="text-sm text-cohere-body-muted">{t("rejectConfirmBody")}</p>
    <p className="dataset-error whitespace-pre-wrap rounded-sm border p-3 text-sm">{reason.trim()}</p>
    <div className="dataset-actions grid gap-3 sm:grid-cols-2">
      <Button variant="outline" disabled={disabled} onClick={() => setConfirming(false)}>{t("editReason")}</Button>
      <Button variant="destructive" disabled={disabled} onClick={() => submit({
        expected_revision: row.revision, decision: "REJECTED", reason: reason.trim(),
      })}>{t("confirmRejection")}</Button>
    </div>
  </section>;
  return <form onSubmit={event => event.preventDefault()} className="space-y-4">
    <fieldset disabled={disabled} className="space-y-4 disabled:opacity-60">
      <label className="block text-sm font-medium">{t("reviewFinalLabel")}
        <select value={label} onChange={event => setLabel(event.target.value)}
          className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3 font-normal">
          <option value="">{t("chooseLabel")}</option>
          {labels.map(item => <option value={item.id} key={item.id}>{item.display_name}</option>)}
          <option value="__new__">{t("newFinalLabel")}</option>
        </select>
      </label>
      {label === "__new__" && <label className="block text-sm">{t("newFinalWord")}
        <input type="text" maxLength={160} value={newWord} onChange={event => setNewWord(event.target.value)}
          className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3" />
      </label>}
      <div className="text-sm">
        <label htmlFor="review-reason" className="block font-medium">{t("curationNotes")}</label>
        <textarea ref={reasonInput} id="review-reason" maxLength={2000} rows={4} value={reason} aria-describedby="review-reason-hint"
          placeholder={t("reviewNotesPlaceholder")} onChange={event => setReason(event.target.value)}
          className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3" />
        <p id="review-reason-hint" className="mt-2 text-sm leading-5 text-cohere-body-muted">{t("reviewReasonHint")}</p>
      </div>
      {isRereview && (
        <p className="rounded-sm border border-amber-600/35 bg-amber-500/10 p-3 text-xs leading-5 text-amber-950 dark:text-amber-100">
          {t("rereviewImpactNote")}
        </p>
      )}
      <div className="dataset-actions grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Button type="button" disabled={!approve || disabled} onClick={() => submit({ expected_revision: row.revision, decision: "APPROVED",
          ...(label === "__new__" ? { final_label_text: newWord.trim() } : { final_label_id: label }),
          ...(reason.trim() ? { reason: reason.trim() } : {}) })}><Check className="size-4" />{isRereview ? t("saveFinalLabelAction") : t("approveAction")}</Button>
        <Button type="button" variant="destructive" disabled={!reason.trim() || disabled}
          onClick={() => setConfirming(true)}>
          <X className="size-4" />{t("rejectAction")}</Button>
      </div>
      {isRereview && onCancel && (
        <Button type="button" variant="outline" disabled={disabled} onClick={onCancel} className="w-full">
          {t("cancelEditAction")}
        </Button>
      )}
      <p className="text-sm leading-5 text-cohere-body-muted">{t("curationDecisionNote")}</p>
    </fieldset>
  </form>;
}

const emptyMessage = { ALL: "emptyAll", PENDING: "reviewQueueEmpty", APPROVED: "emptyApproved", REJECTED: "emptyRejected" } as const;

export default function DatasetCuration() {
  const locale = useLocale();
  const t = useTranslations("workspace.contributions");
  const [page, setPage] = useState<ContributionCollectionPage>({ items: [], next_offset: null, total: 0 });
  const [summary, setSummary] = useState<ContributionSummary | null>(null);
  const [slaSummary, setSlaSummary] = useState<ReviewSlaSummary | null>(null);
  const [labels, setLabels] = useState<DatasetLabel[]>([]);
  const [criteria, setCriteria] = useState({ offset: 0, q: "" });
  const [status, setStatus] = useState<Contribution['status'] | 'ALL'>('PENDING');
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Contribution | null>(null);
  const [editingReviewed, setEditingReviewed] = useState(false);
  const queueSection = useRef<HTMLElement>(null);
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const focusRow = useRef({ id: "", nextId: "", index: 0 });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [success, setSuccess] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const operation = useRef<AbortController | null>(null);
  const requestSequence = useRef(0);
  const load = useCallback(async (signal?: AbortSignal, background = false) => {
    const sequence = ++requestSequence.current;
    if (!background) { setLoading(true); setError(null); }
    try {
      const [queue, catalog, counts, sla] = await Promise.all([
        datasetApi.reviewQueue(criteria.offset, signal, criteria.q, status),
        datasetApi.labels(signal),
        datasetApi.reviewSummary(signal),
        datasetApi.reviewSlaSummary ? datasetApi.reviewSlaSummary(signal).catch(() => null) : Promise.resolve(null),
      ]);
      if (!signal?.aborted && sequence === requestSequence.current) {
        setPage(queue); setLabels(catalog.items); setSummary(counts); setSlaSummary(sla);
        if (!queue.items.length && criteria.offset > 0) {
          setCriteria(value => ({ ...value, offset: Math.max(0, value.offset - CONTRIBUTIONS_PAGE_SIZE) }));
        } else if (!background) {
          setSelected(null); setEditingReviewed(false); setUncertain(false);
        }
        setError(null);
      }
    } catch (cause) {
      if (!signal?.aborted && sequence === requestSequence.current) {
        setError(cause);
        if (!background || (cause instanceof DatasetApiError && [401, 403].includes(cause.status))) {
          setPage({ items: [], next_offset: null, total: 0 }); setSummary(null); setSlaSummary(null); setSelected(null);
        }
      }
    }
    finally { if (!signal?.aborted && !background && sequence === requestSequence.current) setLoading(false); }
  }, [criteria, status]);
  useEffect(() => {
    const controller = new AbortController(); void load(controller.signal);
    return () => { controller.abort(); requestSequence.current += 1; };
  }, [load]);
  useEffect(() => () => operation.current?.abort(), []);
  useDatasetLiveUpdates(useCallback(() => {
    if (!loading && !lock.current && !uncertain) void load(undefined, true);
  }, [load, loading, uncertain]));
  // Keep the inspected revision and form intact when new arrivals shift a page.
  const row = selected;
  const name = (item: Contribution) => item.proposed_label_text ||
    labels.find(label => label.id === item.proposed_label_id)?.display_name || t("candidate", { id: item.id.slice(0, 8) });
  function restoreQueueFocus() {
    const actions = Array.from(queueSection.current?.querySelectorAll<HTMLButtonElement>("button[data-inspect-id]:enabled") ?? []);
    const { id, nextId, index } = focusRow.current;
    const target = actions.find(button => button.dataset.inspectId === id)
      ?? actions.find(button => button.dataset.inspectId === nextId)
      ?? actions[Math.min(index, actions.length - 1)]
      ?? queueHeading.current;
    target?.focus();
  }
  async function submit(input: ReviewInput) {
    if (!row || lock.current || uncertain) return;
    lock.current = true; setSaving(true); setError(null); setSuccess(false);
    const controller = new AbortController(); operation.current = controller;
    try {
      await datasetApi.review(row.id, input, controller.signal);
      if (!controller.signal.aborted) { setSuccess(true); await load(controller.signal); }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause);
        setUncertain(!(cause instanceof DatasetApiError) || [0, 409, 503].includes(cause.status));
      }
    } finally { lock.current = false; if (!controller.signal.aborted) setSaving(false); }
  }
  return <div className="dataset-page dataset-surface dataset-workflow mx-auto max-w-7xl space-y-6 p-4 md:p-8">
    <div className="hidden items-center gap-2 text-xs text-cohere-body-muted lg:flex"><ShieldCheck className="size-4" aria-hidden="true" />{t("curatorRole")}<span aria-hidden="true">/</span>{t("curationTitle")}</div>
    <PageHeader title={t("curatorPanel")} description={t("curationDescription")}
      actions={<Button variant="outline" disabled={loading || saving} onClick={() => void load()}>{t("refreshQueue")}</Button>} />
    <DatasetSummary counts={loading ? null : summary} curator />
    {slaSummary && slaSummary.overdue_pending > 0 && <div role="status" className="flex items-start gap-3 rounded-sm border border-amber-600/40 bg-amber-500/10 p-4 text-sm leading-6 text-amber-950 dark:text-amber-100">
      <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <p>{t("slaOverdueNotice", { count: slaSummary.overdue_pending, days: slaSummary.target_days })}</p>
    </div>}
    {success && <p role="status" className="rounded-sm border border-cohere-green/30 bg-cohere-green/5 p-4 text-sm">{t("reviewSaved")}</p>}
    {error != null && !row && <DatasetErrorNotice error={error} retry={() => void load()} />}
    <section ref={queueSection} className="rounded-sm border border-cohere-hairline" aria-label={t("reviewQueue")}>
      <div className="flex flex-col justify-between gap-4 border-b border-cohere-hairline p-5 sm:flex-row sm:items-center">
        <div><h2 ref={queueHeading} tabIndex={-1} className="text-lg">{t("reviewQueue")}</h2><p className="mt-1 text-sm leading-5 text-cohere-body-muted">{t("curationQueueHint")}</p></div>
        <label className="text-xs">{t('filterStatus')}
          <select value={status} disabled={saving || uncertain}
            onChange={event => { setStatus(event.target.value as Contribution['status'] | 'ALL'); setCriteria(value => ({ ...value, offset: 0 })); }}
            className="mt-1 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm">
            <option value="ALL">{t('allStatuses')}</option>
            {(['PENDING', 'APPROVED', 'REJECTED'] as const).map(value => <option key={value} value={value}>{t('status.' + value)}</option>)}
          </select>
        </label>
        <form role="search" onSubmit={event => { event.preventDefault(); if (!saving && !uncertain) setCriteria({ offset: 0, q: query.trim() }); }} className="flex min-w-0 gap-2 sm:max-w-xs">
          <label htmlFor="curation-search" className="sr-only">{t("curationSearch")}</label>
          <input id="curation-search" type="search" maxLength={160} disabled={saving || uncertain} value={query}
            onChange={event => setQuery(event.target.value)} placeholder={t("curationSearch")}
            className="min-w-0 flex-1 rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm" />
          <Button type="submit" variant="outline" size="icon" disabled={saving || uncertain} aria-label={t("searchButton")}><Search className="size-4" /></Button>
        </form>
      </div>
      {loading ? <DatasetLoading /> : page.items.length ? <div className="dataset-table-container overflow-x-auto"><table className="dataset-table w-full min-w-[960px] text-left text-sm">
        <thead className="border-b border-cohere-hairline bg-cohere-stone/40 text-xs text-cohere-body-muted"><tr>
          {["contributionId", "proposedWord", "contributor", "dateColumn", "durationColumn", "sizeColumn", "statusColumn", "actionsColumn"].map(key => <th key={key} scope="col" className="px-5 py-3 font-medium">{t(key)}</th>)}
        </tr></thead>
        <tbody>{page.items.map((item, index) => <tr key={item.id} className="border-b border-cohere-hairline last:border-0 hover:bg-cohere-stone/30">
          <td data-label={t("contributionId")} className="px-5 py-4 font-mono text-xs" title={item.id}>KON-{item.id.slice(0, 8).toUpperCase()}</td>
          <td data-primary="" data-label={t("proposedWord")} className="max-w-64 break-words px-5 py-4 font-medium">
            <div>{name(item)}</div>
            {item.final_label_id && (
              <div className="mt-0.5 text-xs font-normal text-cohere-body-muted">
                {t("reviewFinalLabel")}: {labels.find(label => label.id === item.final_label_id)?.display_name || item.final_label_id}
              </div>
            )}
          </td>
          <td data-label={t("contributor")} className="px-5 py-4 text-xs text-cohere-body-muted">{t("contributorCode", { id: item.user_id.slice(0, 8) })}</td>
          <td data-label={t("dateColumn")} className="px-5 py-4 text-xs leading-5 text-cohere-body-muted">
            <time dateTime={item.created_at}>
              {new Date(item.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
              <br />
              {new Date(item.created_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
            </time>
          </td>
          <td data-label={t("durationColumn")} className="px-5 py-4 text-xs">{formatDuration(item.duration_ms, locale)}</td>
          <td data-label={t("sizeColumn")} className="px-5 py-4 text-xs">{formatFileSize(item.size_bytes, locale)}</td>
          <td data-wide="" data-label={t("statusColumn")} className="px-5 py-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <ContributionStatus status={item.status} />
              {item.status === "PENDING" && <ReviewSlaBadge contribution={item} />}
              <QualityTierBadge tier={item.quality_tier} />
              {item.status === "APPROVED" && item.preprocessing && <PreprocessingStatusBadge status={item.preprocessing.status} />}
            </div>
          </td>
          <td data-actions="" data-label={t("actionsColumn")} className="px-5 py-4"><Button variant="outline" disabled={saving || uncertain}
            data-inspect-id={item.id} aria-label={t("inspectContribution", { word: name(item) })} onClick={() => {
              focusRow.current = { id: item.id, nextId: page.items[index + 1]?.id || "", index };
              setSelected(item); setEditingReviewed(false); setSuccess(false);
            }}>
            <Video className="size-4" />{t("inspectAction")}</Button></td>
        </tr>)}</tbody>
      </table></div> : error == null && <p className="p-10 text-center text-sm text-cohere-body-muted">{t(criteria.q ? "noResultsTitle" : emptyMessage[status])}</p>}
      {!loading && error == null && page.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline px-5 py-3">
        <p className="text-xs text-cohere-body-muted">{t("pageOf", { number: Math.floor(criteria.offset / CONTRIBUTIONS_PAGE_SIZE) + 1, total: Math.max(1, Math.ceil(page.total / CONTRIBUTIONS_PAGE_SIZE)) })}</p>
        {(criteria.offset > 0 || page.next_offset !== null) && <nav aria-label={t("pagination")} className="flex gap-2">
          <Button variant="outline" disabled={!criteria.offset || saving || uncertain} onClick={() => setCriteria(value => ({ ...value, offset: Math.max(0, value.offset - CONTRIBUTIONS_PAGE_SIZE) }))}>{t("previous")}</Button>
          <Button variant="outline" disabled={page.next_offset === null || saving || uncertain} onClick={() => setCriteria(value => ({ ...value, offset: page.next_offset! }))}>{t("next")}</Button>
        </nav>}
      </div>}
    </section>
    <p className="text-sm text-cohere-body-muted">{t('curationAutoUpdates')}</p>
    <p className="flex items-start gap-3 rounded-sm border border-cohere-hairline bg-cohere-stone/40 p-4 text-sm leading-6 text-cohere-body-muted">
      <ShieldCheck className="mt-0.5 size-5 shrink-0 text-cohere-ink" aria-hidden="true" />{t("curationTechnicalNote")}
    </p>
    <Dialog open={Boolean(row)} onOpenChange={value => { if (!value && !saving) { setSelected(null); setEditingReviewed(false); } }}>
      {row && <DialogContent className="dataset-dialog dataset-surface dataset-workflow max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-5xl" showCloseButton={!saving}
        onEscapeKeyDown={event => { if (saving) event.preventDefault(); }} onInteractOutside={event => event.preventDefault()}
        onCloseAutoFocus={event => { event.preventDefault(); restoreQueueFocus(); }}>
        <DialogTitle>{t("reviewCandidate")} · KON-{row.id.slice(0, 8).toUpperCase()}</DialogTitle>
        <DialogDescription>{t("curationDialogHint")}</DialogDescription>
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="min-w-0">
            <PrivateContributionVideo key={row.id} id={row.id} autoLoad rawRetentionState={row.raw_retention_state} mimeType={row.mime_type} />
          </div>
          <div className="min-w-0 space-y-5">
            {row.status === "PENDING" && row.is_review_overdue && <div className="flex items-center gap-2"><ReviewSlaBadge contribution={row} /></div>}
            <dl className="divide-y divide-cohere-hairline text-sm">{[
              [t("proposedWord"), name(row)],
              [t("fields.created"), new Date(row.created_at).toLocaleString(locale)],
              [t("technicalValidation"), t("technicalPassed")],
              [t("sizeColumn"), formatFileSize(row.size_bytes, locale)],
              [t("resolutionColumn"), row.width + " × " + row.height], [t("durationColumn"), formatDuration(row.duration_ms, locale)],
            ].map(([term, value]) => <div key={term} className="flex justify-between gap-4 py-2.5"><dt className="text-cohere-body-muted">{term}</dt><dd className="break-words text-right font-medium">{value}</dd></div>)}</dl>
            <ContributionAssessmentBadges contribution={row} />
            {error != null && <DatasetErrorNotice error={error} />}
            {uncertain && <div role="alert" className="space-y-3 text-sm leading-6"><p>{t("reviewUncertain")}</p><Button variant="outline" disabled={loading || saving} onClick={() => void load()}>{t("refreshQueue")}</Button></div>}
            {row.status === 'PENDING' ? <ReviewForm key={row.id + ":" + row.revision} row={row} word={name(row)} labels={labels} disabled={saving || uncertain} submit={input => void submit(input)} /> :
              editingReviewed ? (
                <ReviewForm
                  key={row.id + ":" + row.revision + ":edit"}
                  row={row}
                  word={name(row)}
                  labels={labels}
                  disabled={saving || uncertain}
                  isRereview
                  onCancel={() => setEditingReviewed(false)}
                  submit={input => void submit(input)}
                />
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <ContributionStatus status={row.status} />
                    {row.status === "APPROVED" && <PreprocessingStatusBadge status={row.preprocessing?.status} />}
                  </div>
                  {row.rejection_reason && <p className="whitespace-pre-line text-sm">{row.rejection_reason}</p>}
                  {row.final_label_id && <p className="text-sm">{t('reviewFinalLabel')}: {labels.find(label => label.id === row.final_label_id)?.display_name || row.final_label_id}</p>}
                  {(row.raw_retention_state ?? "RETAINED") === "RETAINED" ? (
                    <Button type="button" variant="outline" size="sm" disabled={saving || uncertain} onClick={() => setEditingReviewed(true)}>
                      <Pencil className="size-3.5" aria-hidden="true" />{t("editFinalLabelAction")}
                    </Button>
                  ) : (
                    <p className="text-xs leading-5 text-cohere-body-muted">{t("editFinalLabelPurgedNote")}</p>
                  )}
                </div>
              )}
          </div>
        </div>
      </DialogContent>}
    </Dialog>
  </div>;
}
