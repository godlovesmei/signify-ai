"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Archive, Check, CheckCircle2, Clock3, Database, Download, Loader2, PackageCheck, Pencil, RotateCcw, Search, XCircle } from "lucide-react";
import PageHeader from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  ContributionStatus, DatasetErrorNotice, DatasetLoading,
  PreprocessingStatusBadge, RawRetentionBadge,
} from "./DatasetFeedback";
import DateRangePicker from "./DateRangePicker";
import PrivateContributionVideo from "./PrivateContributionVideo";
import { datasetApi } from "@/lib/dataset/api";
import { buildExportBatches, EXPORT_BATCH_MAX_ITEMS } from "@/lib/dataset/exportBatches";
import { formatFileSize } from "@/lib/dataset/format";
import { CONTRIBUTIONS_PAGE_SIZE } from "@/lib/dataset/types";
import { useDatasetLiveUpdates } from "@/hooks/useDatasetLiveUpdates";
import type {
  Contribution, ContributionCollectionPage, DatasetExportPage, DatasetExportRecord,
  DatasetLabel, PreprocessingStatusValue, PreprocessingSummary, RawRetentionState, SortOrder,
} from "@/lib/dataset/types";

function ExportStateBadge({ state }: { state: DatasetExportRecord["processing_state"] }) {
  const t = useTranslations("workspace.contributions");
  const Icon = state === "READY" ? CheckCircle2 : state === "FAILED" ? XCircle : state === "PROCESSING" ? Loader2 : Clock3;
  const tone = state === "READY" ? "APPROVED" : state === "FAILED" ? "REJECTED" : "PENDING";
  return <span data-dataset-tone={tone} className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs">
    <Icon aria-hidden="true" className={"size-3.5 shrink-0" + (state === "PROCESSING" ? " animate-spin" : "")} />
    <span>{t("exportState." + state)}</span>
  </span>;
}

export default function DatasetPipeline() {
  const locale = useLocale();
  const t = useTranslations("workspace.contributions");
  const numbers = new Intl.NumberFormat(locale);
  const [summary, setSummary] = useState<PreprocessingSummary | null>(null);
  const [page, setPage] = useState<ContributionCollectionPage>({ items: [], next_offset: null, total: 0 });
  const [exportsPage, setExportsPage] = useState<DatasetExportPage>({ items: [], next_offset: null, total: 0 });
  const [labels, setLabels] = useState<DatasetLabel[]>([]);
  const [criteria, setCriteria] = useState<{
    offset: number; q: string; status: PreprocessingStatusValue | "ALL"; retention: RawRetentionState | "ALL";
  }>({ offset: 0, q: "", status: "ALL", retention: "ALL" });
  const [exportCriteria, setExportCriteria] = useState<{
    offset: number; sort: SortOrder; dateFrom: string; dateTo: string;
  }>({ offset: 0, sort: "desc", dateFrom: "", dateTo: "" });
  const [query, setQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState<Record<string, number | null>>({});
  const [purgeRawOnVerify, setPurgeRawOnVerify] = useState(true);
  const [loading, setLoading] = useState(true);
  const [exportsLoading, setExportsLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<Contribution | null>(null);
  const [editLabelId, setEditLabelId] = useState("");
  const [editNewWord, setEditNewWord] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editError, setEditError] = useState<unknown>(null);
  const [error, setError] = useState<unknown>(null);
  const [exportsError, setExportsError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const requestSeq = useRef(0);
  const exportRequestSeq = useRef(0);

  const loadPreprocessing = useCallback(async (signal?: AbortSignal, background = false) => {
    const seq = ++requestSeq.current;
    if (!background) { setLoading(true); setError(null); }
    try {
      const [sum, itemsPage, catalog] = await Promise.all([
        datasetApi.preprocessingSummary(signal),
        datasetApi.preprocessingList(criteria.offset, signal, {
          status: criteria.status === "ALL" ? undefined : criteria.status,
          retention: criteria.retention === "ALL" ? undefined : criteria.retention,
          q: criteria.q,
        }),
        datasetApi.labels(signal),
      ]);
      if (!signal?.aborted && seq === requestSeq.current) {
        setSummary(sum);
        setPage(itemsPage);
        setLabels(catalog.items);
        setError(null);
      }
    } catch (cause) {
      if (!signal?.aborted && seq === requestSeq.current) setError(cause);
    } finally {
      if (!signal?.aborted && !background && seq === requestSeq.current) setLoading(false);
    }
  }, [criteria]);

  const loadExports = useCallback(async (signal?: AbortSignal, background = false) => {
    const seq = ++exportRequestSeq.current;
    if (!background) { setExportsLoading(true); setExportsError(null); }
    try {
      const expPage = await datasetApi.listExports(exportCriteria.offset, signal, {
        sort: exportCriteria.sort,
        ...(exportCriteria.dateFrom ? { dateFrom: exportCriteria.dateFrom } : {}),
        ...(exportCriteria.dateTo ? { dateTo: exportCriteria.dateTo } : {}),
      });
      if (!signal?.aborted && seq === exportRequestSeq.current) {
        if (exportCriteria.offset > 0 && expPage.total > 0 && exportCriteria.offset >= expPage.total) {
          const lastOffset = Math.max(0, Math.ceil(expPage.total / CONTRIBUTIONS_PAGE_SIZE) - 1) * CONTRIBUTIONS_PAGE_SIZE;
          setExportCriteria(current => ({ ...current, offset: lastOffset }));
          return;
        }
        setExportsPage(expPage);
        setExportsError(null);
      }
    } catch (cause) {
      if (!signal?.aborted && seq === exportRequestSeq.current) setExportsError(cause);
    } finally {
      if (!signal?.aborted && !background && seq === exportRequestSeq.current) setExportsLoading(false);
    }
  }, [exportCriteria]);

  const load = useCallback(async (signal?: AbortSignal, background = false) => {
    await Promise.all([
      loadPreprocessing(signal, background),
      loadExports(signal, background),
    ]);
  }, [loadPreprocessing, loadExports]);

  useEffect(() => {
    const controller = new AbortController();
    void loadPreprocessing(controller.signal);
    return () => { controller.abort(); requestSeq.current += 1; };
  }, [loadPreprocessing]);

  useEffect(() => {
    const controller = new AbortController();
    void loadExports(controller.signal);
    return () => { controller.abort(); exportRequestSeq.current += 1; };
  }, [loadExports]);

  useDatasetLiveUpdates(useCallback(() => {
    if (!loading && !exportsLoading && !busyAction && !editTarget) void load(undefined, true);
  }, [load, loading, exportsLoading, busyAction, editTarget]));

  const labelName = (item: Contribution) =>
    labels.find(label => label.id === (item.final_label_id || item.proposed_label_id))?.display_name
    || item.proposed_label_text || t("candidate", { id: item.id.slice(0, 8) });

  const selectedIds = Object.keys(selectedItems);
  const exportBatches = buildExportBatches(
    selectedIds.map(id => ({ id, artifactSizeBytes: selectedItems[id] })),
  );

  const readyOnPage = page.items.filter(item => item.status === "APPROVED" && item.preprocessing?.status === "READY");
  const allReadySelected = readyOnPage.length > 0 && readyOnPage.every(item => Object.prototype.hasOwnProperty.call(selectedItems, item.id));

  function toggleSelection(item: Contribution) {
    setSelectedItems(current => {
      if (Object.prototype.hasOwnProperty.call(current, item.id)) {
        const next = { ...current };
        delete next[item.id];
        return next;
      }
      return { ...current, [item.id]: item.preprocessing?.artifact_size_bytes ?? null };
    });
  }

  function toggleSelectAllReady() {
    if (allReadySelected) {
      setSelectedItems(current => {
        const next = { ...current };
        for (const item of readyOnPage) delete next[item.id];
        return next;
      });
    } else {
      setSelectedItems(current => {
        const next = { ...current };
        for (const item of readyOnPage) next[item.id] = item.preprocessing?.artifact_size_bytes ?? null;
        return next;
      });
    }
  }

  function clearSelection() {
    setSelectedItems({});
  }

  async function handleRetry(id: string) {
    setBusyAction("retry:" + id); setError(null); setNotice(null);
    try {
      await datasetApi.retryPreprocessing(id);
      setNotice(t("adminRetryQueued"));
      await load();
    } catch (cause) {
      setError(cause);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleCreateExport() {
    if (!exportBatches.length) return;
    setBusyAction("export"); setError(null); setNotice(null);
    let queuedBatches = 0;
    let queuedItems = 0;
    try {
      for (const batch of exportBatches) {
        const created = await datasetApi.createExport(batch.ids, purgeRawOnVerify);
        queuedBatches += 1;
        queuedItems += created.item_count;
        setSelectedItems(current => {
          const next = { ...current };
          for (const id of batch.ids) delete next[id];
          return next;
        });
      }
      setNotice(
        queuedBatches === 1
          ? t("adminExportQueued", { count: queuedItems })
          : t("adminExportBatchesQueued", { batches: queuedBatches, count: queuedItems }),
      );
      if (exportCriteria.offset !== 0 && exportCriteria.sort === "desc") {
        setExportCriteria(v => ({ ...v, offset: 0 }));
        await loadPreprocessing();
      } else {
        await load();
      }
    } catch (cause) {
      if (queuedBatches > 0) {
        setNotice(
          queuedBatches === 1
            ? t("adminExportQueued", { count: queuedItems })
            : t("adminExportBatchesQueued", { batches: queuedBatches, count: queuedItems }),
        );
        await load(undefined, true);
      }
      setError(cause);
    } finally {
      setBusyAction(null);
    }
  }

  function openEditLabel(item: Contribution) {
    setEditTarget(item);
    setEditLabelId(item.final_label_id || "");
    setEditNewWord(item.proposed_label_text || "");
    setEditNotes("");
    setEditError(null);
  }

  async function handleSaveEditedLabel(event: React.FormEvent) {
    event.preventDefault();
    if (!editTarget || busyAction) return;
    const isNew = editLabelId === "__new__";
    const trimmedNew = editNewWord.trim();
    if (!editLabelId || (isNew && !trimmedNew)) return;
    if (!isNew && editLabelId === (editTarget.final_label_id || "")) return;
    setBusyAction("relabel:" + editTarget.id);
    setEditError(null);
    setError(null);
    setNotice(null);
    try {
      await datasetApi.review(editTarget.id, {
        expected_revision: editTarget.revision,
        decision: "APPROVED",
        ...(isNew ? { final_label_text: trimmedNew } : { final_label_id: editLabelId }),
        ...(editNotes.trim() ? { reason: editNotes.trim() } : {}),
      });
      const editedId = editTarget.id;
      setSelectedItems(current => {
        if (!Object.prototype.hasOwnProperty.call(current, editedId)) return current;
        const next = { ...current };
        delete next[editedId];
        return next;
      });
      setEditTarget(null);
      setNotice(t("finalLabelUpdated"));
      await load();
    } catch (cause) {
      setEditError(cause);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDownloadExport(exportId: string) {
    setBusyAction("download:" + exportId); setError(null);
    try {
      const { blob, filename } = await datasetApi.downloadExport(exportId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      setError(cause);
    } finally {
      setBusyAction(null);
    }
  }

  return <div className="dataset-page dataset-surface dataset-workflow mx-auto max-w-7xl space-y-6 p-4 md:p-8">
    <div className="hidden items-center gap-2 text-xs text-cohere-body-muted lg:flex">
      <Database className="size-4" aria-hidden="true" />{t("curatorRole")}<span aria-hidden="true">/</span>{t("pipelinePanel")}
    </div>
    <PageHeader
      title={t("pipelinePanel")}
      description={t("adminDatasetDescription")}
      actions={<Button variant="outline" disabled={loading || exportsLoading || Boolean(busyAction)} onClick={() => void load()}>{t("refreshQueue")}</Button>}
    />

    <section aria-label={t("adminSummaryLabel")} className="grid grid-cols-2 gap-3 lg:grid-cols-5">
      {[
        { key: "ready", title: t("preprocessingStatus.READY"), value: summary ? numbers.format(summary.READY) : "—", note: t("adminReadyNote"), Icon: PackageCheck },
        { key: "active", title: t("adminInProgressTitle"), value: summary ? numbers.format(summary.QUEUED + summary.PROCESSING) : "—", note: t("adminInProgressNote"), Icon: Clock3 },
        { key: "failed", title: t("preprocessingStatus.FAILED"), value: summary ? numbers.format(summary.FAILED) : "—", note: t("adminFailedNote"), Icon: XCircle },
        { key: "purged", title: t("rawRetention.PURGED"), value: summary ? numbers.format(summary.raw_purged) : "—", note: t("adminPurgedNote"), Icon: Archive },
        {
          key: "storage",
          title: t("adminStorageTitle"),
          value: summary ? formatFileSize(summary.total_preprocessed_bytes, locale) : "—",
          note: summary ? t("adminStorageComparison", {
            raw: formatFileSize(summary.ready_source_bytes, locale),
            frames: numbers.format(summary.total_frames),
          }) : "—",
          Icon: Database,
        },
      ].map(({ key, title, value, note, Icon }) => (
        <article key={key} className="flex min-w-0 flex-col rounded-sm border border-cohere-hairline bg-cohere-stone/35 p-4">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-xs text-cohere-body-muted sm:text-sm">{title}</h2>
            <Icon className="size-4 shrink-0 text-cohere-body-muted" aria-hidden="true" />
          </div>
          <p className="mt-1 text-2xl tabular-nums">{value}</p>
          <p className="mt-1 text-xs leading-5 text-cohere-body-muted">{note}</p>
        </article>
      ))}
    </section>

    {notice && <p role="status" className="rounded-sm border border-cohere-green/30 bg-cohere-green/5 p-4 text-sm">{notice}</p>}
    {error != null && <DatasetErrorNotice error={error} retry={() => void load()} />}

    <section className="rounded-sm border border-cohere-hairline" aria-label={t("adminPreprocessingSection")}>
      <div className="flex flex-col gap-4 border-b border-cohere-hairline p-5">
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div>
            <h2 className="text-lg">{t("adminPreprocessingSection")}</h2>
            <p className="mt-1 text-sm leading-5 text-cohere-body-muted">{t("adminPreprocessingHint")}</p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">{t("adminFilterPreprocessing")}
              <select
                value={criteria.status}
                disabled={Boolean(busyAction)}
                onChange={event => setCriteria(v => ({ ...v, offset: 0, status: event.target.value as PreprocessingStatusValue | "ALL" }))}
                className="mt-1 block rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm"
              >
                <option value="ALL">{t("allStatuses")}</option>
                {(["READY", "QUEUED", "PROCESSING", "FAILED"] as const).map(st => (
                  <option key={st} value={st}>{t("preprocessingStatus." + st)}</option>
                ))}
              </select>
            </label>
            <label className="text-xs">{t("adminFilterRetention")}
              <select
                value={criteria.retention}
                disabled={Boolean(busyAction)}
                onChange={event => setCriteria(v => ({ ...v, offset: 0, retention: event.target.value as RawRetentionState | "ALL" }))}
                className="mt-1 block rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm"
              >
                <option value="ALL">{t("allStatuses")}</option>
                {(["RETAINED", "PURGE_PENDING", "PURGED"] as const).map(st => (
                  <option key={st} value={st}>{t("rawRetention." + st)}</option>
                ))}
              </select>
            </label>
            <form role="search" onSubmit={event => { event.preventDefault(); setCriteria(v => ({ ...v, offset: 0, q: query.trim() })); }} className="flex gap-2">
              <label htmlFor="admin-prep-search" className="sr-only">{t("curationSearch")}</label>
              <input
                id="admin-prep-search"
                type="search"
                maxLength={160}
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t("curationSearch")}
                className="min-w-0 rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm"
              />
              <Button type="submit" variant="outline" size="icon" aria-label={t("searchButton")}><Search className="size-4" /></Button>
            </form>
          </div>
        </div>

        <div className="flex flex-col justify-between gap-3 rounded-sm border border-cohere-hairline bg-cohere-stone/40 p-4 sm:flex-row sm:items-center">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" disabled={!readyOnPage.length || Boolean(busyAction)} onClick={toggleSelectAllReady}>
                {allReadySelected ? t("adminDeselectReady") : t("adminSelectReady")}
              </Button>
              {selectedIds.length > 0 && (
                <Button type="button" variant="outline" size="sm" disabled={Boolean(busyAction)} onClick={clearSelection}>
                  {t("adminClearSelection")}
                </Button>
              )}
              <span className="text-sm text-cohere-body-muted">{t("adminSelectedCount", { count: selectedIds.length })}</span>
            </div>
            {exportBatches.length > 1 && (
              <p className="text-xs text-cohere-body-muted">
                {t("adminExportBatchHint", { batches: exportBatches.length, maxItems: EXPORT_BATCH_MAX_ITEMS })}
              </p>
            )}
            <label className="flex items-center gap-2 text-xs text-cohere-body-muted">
              <input
                type="checkbox"
                checked={purgeRawOnVerify}
                onChange={event => setPurgeRawOnVerify(event.target.checked)}
              />
              <span>{t("adminPurgeToggleLabel")}</span>
            </label>
          </div>
          <Button
            type="button"
            disabled={!selectedIds.length || Boolean(busyAction)}
            isLoading={busyAction === "export"}
            onClick={() => void handleCreateExport()}
          >
            <PackageCheck className="size-4" />{t("adminExportNow")}
          </Button>
        </div>
      </div>

      {loading ? <DatasetLoading /> : page.items.length ? (
        <div className="dataset-table-container overflow-x-auto">
          <table className="dataset-table w-full min-w-[1080px] text-left text-sm">
            <thead className="border-b border-cohere-hairline bg-cohere-stone/40 text-xs text-cohere-body-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminSelectColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("contributionId")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("reviewFinalLabel")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("dateColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminCurationStatusColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminPreprocessingStatusColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminFramesSizeColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminRetentionColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("actionsColumn")}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map(item => {
                const prep = item.preprocessing;
                const canExport = item.status === "APPROVED" && prep?.status === "READY";
                const canRetry = prep?.status === "FAILED" && (item.raw_retention_state ?? "RETAINED") === "RETAINED";
                const canEditLabel = item.status === "APPROVED" && (item.raw_retention_state ?? "RETAINED") === "RETAINED";
                const checked = Object.prototype.hasOwnProperty.call(selectedItems, item.id);
                return (
                  <tr key={item.id} className="border-b border-cohere-hairline last:border-0 hover:bg-cohere-stone/30">
                    <td className="px-4 py-4">
                      <input
                        type="checkbox"
                        aria-label={t("adminSelectContribution", { word: labelName(item) })}
                        disabled={!canExport || Boolean(busyAction)}
                        checked={checked}
                        onChange={() => toggleSelection(item)}
                      />
                    </td>
                    <td className="px-4 py-4 font-mono text-xs" title={item.id}>KON-{item.id.slice(0, 8).toUpperCase()}</td>
                    <td className="max-w-48 break-words px-4 py-4 font-medium">{labelName(item)}</td>
                    <td className="px-4 py-4 text-xs leading-5 text-cohere-body-muted">
                      <time dateTime={item.created_at}>
                        {new Date(item.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}
                        <br />
                        {new Date(item.created_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}
                      </time>
                    </td>
                    <td className="px-4 py-4"><ContributionStatus status={item.status} /></td>
                    <td className="px-4 py-4 space-y-1">
                      <PreprocessingStatusBadge status={prep?.status} />
                      {prep?.attempt_count != null && prep.attempt_count > 0 && (
                        <p className="text-xs text-cohere-body-muted">{t("adminAttempts", { count: prep.attempt_count })}</p>
                      )}
                      {prep?.status === "FAILED" && prep.error_message && (
                        <p className="max-w-xs break-words text-xs text-red-700 dark:text-red-300">{prep.error_message}</p>
                      )}
                    </td>
                    <td className="px-4 py-4 text-xs text-cohere-body-muted">
                      {prep?.frame_count != null ? (
                        <div>
                          <p className="font-medium text-cohere-ink">{prep.frame_count} frame · {prep.output_width}×{prep.output_height}</p>
                          <p>{formatFileSize(item.size_bytes, locale)} → {prep.artifact_size_bytes != null ? formatFileSize(prep.artifact_size_bytes, locale) : "—"}</p>
                        </div>
                      ) : (
                        <span>{formatFileSize(item.size_bytes, locale)}</span>
                      )}
                    </td>
                    <td className="px-4 py-4"><RawRetentionBadge state={item.raw_retention_state} /></td>
                    <td className="px-4 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        {canRetry && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={Boolean(busyAction)}
                            isLoading={busyAction === "retry:" + item.id}
                            onClick={() => void handleRetry(item.id)}
                          >
                            <RotateCcw className="size-3.5" />{t("adminRetryAction")}
                          </Button>
                        )}
                        {canEditLabel && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            aria-label={t("adminEditLabelAria", { word: labelName(item) })}
                            disabled={Boolean(busyAction)}
                            onClick={() => openEditLabel(item)}
                          >
                            <Pencil className="size-3.5" />{t("adminEditLabelAction")}
                          </Button>
                        )}
                        {!canRetry && !canEditLabel && (
                          <span className="text-xs text-cohere-body-muted">—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="p-10 text-center text-sm text-cohere-body-muted">{t("adminPreprocessingEmpty")}</p>
      )}

      {!loading && page.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline px-5 py-3">
          <p className="text-xs text-cohere-body-muted">
            {t("pageOf", { number: Math.floor(criteria.offset / CONTRIBUTIONS_PAGE_SIZE) + 1, total: Math.max(1, Math.ceil(page.total / CONTRIBUTIONS_PAGE_SIZE)) })}
          </p>
          {(criteria.offset > 0 || page.next_offset !== null) && (
            <nav aria-label={t("pagination")} className="flex gap-2">
              <Button variant="outline" disabled={!criteria.offset || Boolean(busyAction)} onClick={() => setCriteria(v => ({ ...v, offset: Math.max(0, v.offset - CONTRIBUTIONS_PAGE_SIZE) }))}>{t("previous")}</Button>
              <Button variant="outline" disabled={page.next_offset === null || Boolean(busyAction)} onClick={() => setCriteria(v => ({ ...v, offset: page.next_offset! }))}>{t("next")}</Button>
            </nav>
          )}
        </div>
      )}
    </section>

    <section className="rounded-sm border border-cohere-hairline" aria-label={t("adminExportsSection")}>
      <div className="flex flex-col justify-between gap-4 border-b border-cohere-hairline p-5 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-lg">{t("adminExportsSection")}</h2>
            {!exportsLoading && (
              <span className="inline-flex items-center rounded-full border border-cohere-hairline bg-cohere-stone/50 px-2.5 py-0.5 text-xs tabular-nums text-cohere-body-muted">
                {t("adminExportsCount", { count: numbers.format(exportsPage.total) })}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm leading-5 text-cohere-body-muted">{t("adminExportsHint")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1 text-xs">
            <label htmlFor="admin-exports-date-range">{t("dateRangeFilter")}</label>
            <DateRangePicker
              id="admin-exports-date-range"
              align="end"
              dateFrom={exportCriteria.dateFrom}
              dateTo={exportCriteria.dateTo}
              disabled={Boolean(busyAction)}
              ariaLabel={t("dateRangeFilter")}
              className="w-full sm:w-64"
              onChange={({ dateFrom, dateTo }) =>
                setExportCriteria(v => ({ ...v, offset: 0, dateFrom, dateTo }))
              }
            />
          </div>
          <label className="text-xs">
            {t("sortLabel")}
            <select
              value={exportCriteria.sort}
              disabled={Boolean(busyAction)}
              onChange={event =>
                setExportCriteria(v => ({ ...v, offset: 0, sort: event.target.value as SortOrder }))
              }
              className="mt-1 block rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm text-cohere-ink"
            >
              <option value="desc">{t("sortNewest")}</option>
              <option value="asc">{t("sortOldest")}</option>
            </select>
          </label>
        </div>
      </div>

      {exportsError != null ? (
        <div className="p-5"><DatasetErrorNotice error={exportsError} retry={() => void loadExports()} /></div>
      ) : exportsLoading ? <DatasetLoading /> : exportsPage.items.length ? (
        <div className="dataset-table-container overflow-x-auto">
          <table className="dataset-table w-full min-w-[880px] text-left text-sm">
            <thead className="border-b border-cohere-hairline bg-cohere-stone/40 text-xs text-cohere-body-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminExportIdColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("statusColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminExportItemsColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminExportSizeColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("adminExportPurgeColumn")}</th>
                <th scope="col" className="px-4 py-3 font-medium">{t("actionsColumn")}</th>
              </tr>
            </thead>
            <tbody>
              {exportsPage.items.map(exp => (
                <tr key={exp.id} className="border-b border-cohere-hairline last:border-0 hover:bg-cohere-stone/30">
                  <td data-primary="" data-label={t("adminExportIdColumn")} className="px-4 py-4 font-mono text-xs" title={exp.id}>
                    <div translate="no">EXP-{exp.id.slice(0, 8).toUpperCase()}</div>
                    <time dateTime={exp.created_at} className="font-sans text-cohere-body-muted">{new Date(exp.created_at).toLocaleString(locale)}</time>
                  </td>
                  <td data-label={t("statusColumn")} className="px-4 py-4 space-y-1">
                    <ExportStateBadge state={exp.processing_state} />
                    {exp.error_message && <p className="max-w-xs break-words text-xs text-red-700 dark:text-red-300">{exp.error_message}</p>}
                  </td>
                  <td data-label={t("adminExportItemsColumn")} className="px-4 py-4 text-xs tabular-nums">{t("adminExportSampleCount", { count: exp.item_count })}</td>
                  <td data-label={t("adminExportSizeColumn")} className="px-4 py-4 text-xs tabular-nums text-cohere-body-muted">
                    <div>{formatFileSize(exp.total_source_bytes, locale)} → {formatFileSize(exp.total_preprocessed_bytes, locale)}</div>
                    {exp.archive_size_bytes != null && <div className="font-medium text-cohere-ink">ZIP: {formatFileSize(exp.archive_size_bytes, locale)}</div>}
                  </td>
                  <td data-label={t("adminExportPurgeColumn")} className="px-4 py-4 text-xs text-cohere-body-muted">
                    {exp.purge_raw_on_verify
                      ? t("adminExportPurgeCount", { purged: exp.raw_purge_completed_count, total: exp.item_count })
                      : t("adminExportPurgeDisabled")}
                  </td>
                  <td data-actions="" data-label={t("actionsColumn")} className="px-4 py-4">
                    {exp.processing_state === "READY" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={Boolean(busyAction)}
                        isLoading={busyAction === "download:" + exp.id}
                        onClick={() => void handleDownloadExport(exp.id)}
                      >
                        <Download className="size-3.5" aria-hidden="true" />{t("adminDownloadZip")}
                      </Button>
                    ) : (
                      <span className="text-xs text-cohere-body-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center p-10 text-center">
          <p className="text-sm text-cohere-body-muted">
            {exportCriteria.dateFrom || exportCriteria.dateTo ? t("adminExportsFilteredEmpty") : t("adminExportsEmpty")}
          </p>
          {(exportCriteria.dateFrom || exportCriteria.dateTo) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => setExportCriteria(v => ({ ...v, offset: 0, dateFrom: "", dateTo: "" }))}
            >
              {t("clearFilters")}
            </Button>
          )}
        </div>
      )}

      {!exportsLoading && exportsError == null && exportsPage.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline px-5 py-3">
          <p className="text-xs tabular-nums text-cohere-body-muted">
            {t("adminExportsRangeSummary", {
              start: numbers.format(exportCriteria.offset + 1),
              end: numbers.format(exportCriteria.offset + exportsPage.items.length),
              total: numbers.format(exportsPage.total),
              number: Math.floor(exportCriteria.offset / CONTRIBUTIONS_PAGE_SIZE) + 1,
              pages: Math.max(1, Math.ceil(exportsPage.total / CONTRIBUTIONS_PAGE_SIZE)),
            })}
          </p>
          {(exportCriteria.offset > 0 || exportsPage.next_offset !== null) && (
            <nav aria-label={t("adminExportsSection") + " " + t("pagination")} className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={!exportCriteria.offset || Boolean(busyAction)}
                onClick={() => setExportCriteria(v => ({ ...v, offset: Math.max(0, v.offset - CONTRIBUTIONS_PAGE_SIZE) }))}
              >
                {t("previous")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={exportsPage.next_offset === null || Boolean(busyAction)}
                onClick={() => setExportCriteria(v => ({ ...v, offset: exportsPage.next_offset! }))}
              >
                {t("next")}
              </Button>
            </nav>
          )}
        </div>
      )}
    </section>

    <Dialog open={Boolean(editTarget)} onOpenChange={open => { if (!open && !busyAction) setEditTarget(null); }}>
      {editTarget && (
        <DialogContent
          className="dataset-dialog dataset-surface dataset-workflow max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-4xl"
          showCloseButton={!busyAction}
          onEscapeKeyDown={event => { if (busyAction) event.preventDefault(); }}
          onInteractOutside={event => event.preventDefault()}
        >
          <DialogTitle>{t("editFinalLabelTitle")} · KON-{editTarget.id.slice(0, 8).toUpperCase()}</DialogTitle>
          <DialogDescription>{t("editFinalLabelDescription")}</DialogDescription>
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="min-w-0">
              <PrivateContributionVideo
                key={editTarget.id}
                id={editTarget.id}
                autoLoad
                rawRetentionState={editTarget.raw_retention_state}
                mimeType={editTarget.mime_type}
              />
            </div>
            <form onSubmit={event => void handleSaveEditedLabel(event)} className="min-w-0 space-y-4">
              <dl className="divide-y divide-cohere-hairline text-sm">
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-cohere-body-muted">{t("reviewFinalLabel")}</dt>
                  <dd className="font-medium">{labelName(editTarget)}</dd>
                </div>
                <div className="flex justify-between gap-4 py-2">
                  <dt className="text-cohere-body-muted">{t("fields.created")}</dt>
                  <dd className="text-right font-medium">{new Date(editTarget.created_at).toLocaleString(locale)}</dd>
                </div>
              </dl>
              <label className="block text-sm font-medium">
                {t("reviewFinalLabel")}
                <select
                  value={editLabelId}
                  disabled={Boolean(busyAction)}
                  onChange={event => setEditLabelId(event.target.value)}
                  className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3 font-normal"
                >
                  <option value="">{t("chooseLabel")}</option>
                  {labels.map(item => <option value={item.id} key={item.id}>{item.display_name}</option>)}
                  <option value="__new__">{t("newFinalLabel")}</option>
                </select>
              </label>
              {editLabelId === "__new__" && (
                <label className="block text-sm">
                  {t("newFinalWord")}
                  <input
                    type="text"
                    maxLength={160}
                    disabled={Boolean(busyAction)}
                    value={editNewWord}
                    onChange={event => setEditNewWord(event.target.value)}
                    className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3"
                  />
                </label>
              )}
              <label className="block text-sm font-medium">
                {t("curationNotes")}
                <textarea
                  maxLength={2000}
                  rows={3}
                  disabled={Boolean(busyAction)}
                  value={editNotes}
                  onChange={event => setEditNotes(event.target.value)}
                  placeholder={t("editFinalLabelNotesPlaceholder")}
                  className="mt-2 block w-full rounded-sm border border-cohere-hairline bg-cohere-canvas p-3 font-normal"
                />
              </label>
              <p className="rounded-sm border border-amber-600/35 bg-amber-500/10 p-3 text-xs leading-5 text-amber-950 dark:text-amber-100">
                {t("rereviewImpactNote")}
              </p>
              {editError != null && <DatasetErrorNotice error={editError} />}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  disabled={
                    Boolean(busyAction)
                    || !editLabelId
                    || (editLabelId === "__new__" && !editNewWord.trim())
                    || (editLabelId !== "__new__" && editLabelId === (editTarget.final_label_id || ""))
                  }
                  isLoading={busyAction === "relabel:" + editTarget.id}
                >
                  <Check className="size-4" />{t("saveFinalLabelAction")}
                </Button>
                <Button type="button" variant="outline" disabled={Boolean(busyAction)} onClick={() => setEditTarget(null)}>
                  {t("cancelEditAction")}
                </Button>
              </div>
            </form>
          </div>
        </DialogContent>
      )}
    </Dialog>
  </div>;
}
