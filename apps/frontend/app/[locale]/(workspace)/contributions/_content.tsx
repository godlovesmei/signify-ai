"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Plus, Video, Play, Search, Check } from "lucide-react";
import { Link } from "@/i18n/navigation";
import PageHeader from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import PrivateContributionVideo from "@/components/features/dataset/PrivateContributionVideo";
import EditProposedLabelForm from "@/components/features/dataset/EditProposedLabelForm";
import DateRangePicker, { isValidIsoDate } from "@/components/features/dataset/DateRangePicker";
import { ContributionStatus, ContributionReviewFeedback, DatasetErrorNotice, DatasetLoading } from "@/components/features/dataset/DatasetFeedback";
import DatasetSummary from "@/components/features/dataset/DatasetSummary";
import DatasetReviewNotice from "@/components/features/dataset/DatasetReviewNotice";
import { datasetApi } from "@/lib/dataset/api";
import { formatDuration, formatFileSize } from "@/lib/dataset/format";
import { CONTRIBUTIONS_PAGE_SIZE } from "@/lib/dataset/types";
import type { Contribution, ContributionCollectionPage, ContributionSummary, ContributionStatusValue, DatasetLabel, SortOrder } from "@/lib/dataset/types";

type CollectionCriteria = {
  offset: number;
  q: string;
  status?: ContributionStatusValue;
  dateFrom?: string;
  dateTo?: string;
  sort?: SortOrder;
};

function readCriteria(params: Pick<URLSearchParams, "get">): CollectionCriteria {
  const status = params.get("status");
  const page = Number(params.get("page"));
  const offset = (page - 1) * CONTRIBUTIONS_PAGE_SIZE;
  const rawFrom = (params.get("from") || "").trim();
  const rawTo = (params.get("to") || "").trim();
  let dateFrom = isValidIsoDate(rawFrom) ? rawFrom : undefined;
  let dateTo = isValidIsoDate(rawTo) ? rawTo : undefined;
  if (dateFrom && dateTo && dateFrom > dateTo) {
    [dateFrom, dateTo] = [dateTo, dateFrom];
  }
  const rawSort = params.get("sort");
  const sort: SortOrder | undefined = rawSort === "asc" ? "asc" : undefined;
  return {
    q: (params.get("q") || "").trim().slice(0, 160),
    status: status === "PENDING" || status === "APPROVED" || status === "REJECTED" ? status : undefined,
    offset: Number.isInteger(page) && Number.isSafeInteger(offset) && offset > 0 ? offset : 0,
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    ...(sort ? { sort } : {}),
  };
}

function collectionUrl(criteria: CollectionCriteria) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries({
    q: criteria.q,
    status: criteria.status,
    from: criteria.dateFrom,
    to: criteria.dateTo,
    sort: criteria.sort === "asc" ? "asc" : undefined,
    page: criteria.offset ? String(1 + criteria.offset / CONTRIBUTIONS_PAGE_SIZE) : undefined,
  })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  return url.pathname + url.search + url.hash;
}

export default function ContributionsContent() {
  const t = useTranslations("workspace.contributions");
  const locale = useLocale();
  const [page, setPage] = useState<ContributionCollectionPage>({ items: [], next_offset: null, total: 0 });
  const [summary, setSummary] = useState<ContributionSummary | null>(null);
  const [labels, setLabels] = useState<DatasetLabel[]>([]);
  const router = useRouter();
  const params = useSearchParams();
  const criteria = useMemo(() => readCriteria(params), [params]);
  const submitted = params.get("submitted");
  const searchInput = useRef<HTMLInputElement>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (searchInput.current) searchInput.current.value = criteria.q;
  }, [criteria.q]);
  function applyCriteria(next: CollectionCriteria) {
    const href = collectionUrl(next);
    if (href !== location.pathname + location.search + location.hash) router.push(href, { scroll: false });
  }
  const [selected, setSelected] = useState<Contribution | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError(null);
    try {
      const [result, catalog, counts] = await Promise.all([
        datasetApi.list(criteria.offset, signal, {
          q: criteria.q,
          status: criteria.status,
          ...(criteria.dateFrom ? { dateFrom: criteria.dateFrom } : {}),
          ...(criteria.dateTo ? { dateTo: criteria.dateTo } : {}),
          ...(criteria.sort ? { sort: criteria.sort } : {}),
        }),
        datasetApi.labels(signal).catch(() => ({ items: [] })),
        datasetApi.summary(signal),
      ]);
      if (signal?.aborted) return;
      if (criteria.offset && criteria.offset >= result.total) {
        const offset = Math.max(0, Math.ceil(result.total / CONTRIBUTIONS_PAGE_SIZE) - 1) * CONTRIBUTIONS_PAGE_SIZE;
        const corrected = { ...criteria, offset };
        router.replace(collectionUrl(corrected), { scroll: false });
        return;
      }
      setPage(result); setLabels(catalog.items); setSummary(counts);
    } catch (cause) { if (!signal?.aborted) { setError(cause); setPage({ items: [], next_offset: null, total: 0 }); setSummary(null); } }
    finally { if (!signal?.aborted) setLoading(false); }
  }, [criteria, router]);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, attempt]);
  function name(item: Contribution) {
    return labels.find(label => label.id === (item.final_label_id || item.proposed_label_id))?.display_name ||
      item.proposed_label_text || t("candidate", { id: item.id.slice(0, 8) });
  }
  function open(item: Contribution, button: HTMLButtonElement) { opener.current = button; setSelected(item); }
  const confirmed = !loading && error == null && page.items.some(item => item.id === submitted);
  return <div className="workspace-page-container dataset-page dataset-surface dataset-workflow">
    <PageHeader
      title={t("title")}
      description={t("description")}
      className="mb-5"
      actions={<Button asChild><Link href="/contributions/new"><Plus className="size-4" />{t("new")}</Link></Button>}
    />
    {confirmed && <div role="status" className="mb-3 flex items-start gap-3 rounded-sm border border-cohere-green/30 bg-cohere-green/5 p-4">
      <Check className="mt-0.5 size-5 shrink-0 text-cohere-ink" aria-hidden="true" />
      <div><p className="text-sm font-medium">{t("sentTitle")}</p><p className="mt-1 text-xs leading-5 text-cohere-body-muted">{t("sentBody")}</p></div>
    </div>}
    <DatasetSummary counts={loading ? null : summary} />
    <DatasetReviewNotice collapsible />
    <form role="search" onSubmit={event => { event.preventDefault(); applyCriteria({ ...criteria, offset: 0, q: searchInput.current?.value.trim() ?? "" }); }}
      className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2 lg:flex lg:flex-wrap lg:items-center lg:gap-3">
      <div className="relative min-w-0 flex-1 lg:min-w-[14rem]">
        <Search className="pointer-events-none absolute left-3 top-3 size-4 text-cohere-slate" aria-hidden="true" />
        <label htmlFor="collection-search" className="sr-only">{t("searchLabel")}</label>
        <input ref={searchInput} name="q" id="collection-search" type="search" maxLength={160} defaultValue={criteria.q}
          placeholder={t("searchPlaceholder")} className="min-h-10 w-full rounded-sm border border-cohere-hairline bg-cohere-canvas py-2 pl-9 pr-3 text-sm" />
      </div>
      <Button type="submit" variant="outline">{t("searchButton")}</Button>
      <div className="col-span-2 grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex lg:items-center lg:gap-2.5">
        <DateRangePicker
          id="collection-date-range"
          align="end"
          dateFrom={criteria.dateFrom || ""}
          dateTo={criteria.dateTo || ""}
          ariaLabel={t("dateRangeFilter")}
          className="w-full lg:w-60"
          onChange={({ dateFrom, dateTo }) =>
            applyCriteria({
              ...criteria,
              offset: 0,
              dateFrom: dateFrom || undefined,
              dateTo: dateTo || undefined,
            })
          }
        />
        <div>
          <label className="sr-only" htmlFor="collection-status">{t("filterStatus")}</label>
          <select id="collection-status" value={criteria.status || ""}
            onChange={event => applyCriteria({ ...criteria, offset: 0, status: (event.target.value || undefined) as ContributionStatusValue | undefined })}
            className="min-h-11 w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm text-cohere-ink lg:w-44">
            <option value="">{t("allStatuses")}</option>
            {(["PENDING", "APPROVED", "REJECTED"] as const).map(status => <option value={status} key={status}>{t("status." + status)}</option>)}
          </select>
        </div>
        <div>
          <label className="sr-only" htmlFor="collection-sort">{t("sortLabel")}</label>
          <select id="collection-sort" value={criteria.sort || "desc"}
            onChange={event => applyCriteria({
              ...criteria,
              offset: 0,
              sort: event.target.value === "asc" ? "asc" : undefined,
            })}
            className="min-h-11 w-full rounded-sm border border-cohere-hairline bg-cohere-canvas px-3 py-2 text-sm text-cohere-ink lg:w-40">
            <option value="desc">{t("sortNewest")}</option>
            <option value="asc">{t("sortOldest")}</option>
          </select>
        </div>
      </div>
    </form>
    <section aria-label={t("recentTitle")} className="overflow-hidden rounded-sm border border-cohere-hairline">
      <div className="border-b border-cohere-hairline px-4 py-3">
        <h2 className="text-sm font-medium">{t("recentTitle")}</h2>
      </div>
      {loading ? <DatasetLoading /> : error != null ? <div className="p-4"><DatasetErrorNotice error={error} retry={() => setAttempt(value => value + 1)} /></div> :
        !page.items.length ? <div className="flex flex-col items-center justify-center bg-cohere-stone/30 px-4 py-6 text-center">
          <Video className="mb-4 size-8 text-cohere-slate" aria-hidden="true" />
          <h3 className="text-xl">{t(criteria.q || criteria.status || criteria.dateFrom || criteria.dateTo ? "noResultsTitle" : "emptyTitle")}</h3>
          <p className="mt-3 max-w-md text-sm leading-6 text-cohere-body-muted">{t(criteria.q || criteria.status || criteria.dateFrom || criteria.dateTo ? "noResultsBody" : "emptyBody")}</p>
          {(criteria.q || criteria.status || criteria.dateFrom || criteria.dateTo) && <Button variant="outline" className="mt-4" onClick={() => {
            if (searchInput.current) searchInput.current.value = "";
            applyCriteria({ offset: 0, q: "" });
            searchInput.current?.focus();
          }}>{t("clearFilters")}</Button>}
        </div> : <div className="dataset-table-container overflow-x-auto">
          <table className="dataset-table w-full min-w-[580px] text-left text-sm">
            <thead className="border-b border-cohere-hairline bg-cohere-stone/50 text-xs text-cohere-body-muted"><tr>
              <th scope="col" className="px-4 py-3 font-medium">{t("wordColumn")}</th><th scope="col" className="px-4 py-3 font-medium">{t("dateColumn")}</th>
              <th scope="col" className="px-4 py-3 font-medium">{t("statusColumn")}</th><th scope="col" className="px-4 py-3 text-right font-medium">{t("actionsColumn")}</th>
            </tr></thead>
            <tbody>{page.items.map(item => <tr key={item.id} className="border-b border-cohere-hairline last:border-0 hover:bg-cohere-stone/40">
              <td data-primary="" data-label={t("wordColumn")} className="max-w-64 px-4 py-4"><div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-sm border border-cohere-hairline bg-cohere-stone"><Video className="size-4 text-cohere-slate" aria-hidden="true" /></span>
                <button type="button" onClick={event => open(item, event.currentTarget)} className="min-w-0 flex-1 whitespace-normal break-words text-left font-medium underline-offset-4 [overflow-wrap:anywhere] hover:underline">{name(item)}</button>
              </div></td>
              <td data-label={t("dateColumn")} className="px-4 py-4 text-xs leading-5 text-cohere-body-muted">
                <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" })}<br />{new Date(item.created_at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time>
              </td>
              <td data-label={t("statusColumn")} data-wide={item.status === "REJECTED" ? "" : undefined} className="max-w-80 px-4 py-4"><ContributionStatus status={item.status} /><ContributionReviewFeedback contribution={item} compact /></td>
              <td data-actions="" data-label={t("actionsColumn")} className="px-4 py-4 text-right"><Button variant="outline" size="icon" aria-label={t("playContribution", { word: name(item) })}
                onClick={event => open(item, event.currentTarget)}><Play className="size-3.5" /><span data-mobile-action="">{t("playVideo")}</span></Button></td>
            </tr>)}</tbody>
          </table>
        </div>}
      {!loading && error == null && page.total > 0 && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline px-4 py-3">
        <p className="text-xs text-cohere-body-muted">{t("pageOf", { number: Math.floor(criteria.offset / CONTRIBUTIONS_PAGE_SIZE) + 1, total: Math.max(1, Math.ceil(page.total / CONTRIBUTIONS_PAGE_SIZE)) })}</p>
        {(criteria.offset > 0 || page.next_offset != null) && <nav aria-label={t("pagination")} className="flex items-center gap-3">
          <Button variant="outline" disabled={criteria.offset === 0} onClick={() => applyCriteria({ ...criteria, offset: Math.max(0, criteria.offset - CONTRIBUTIONS_PAGE_SIZE) })}>{t("previous")}</Button>
          <Button variant="outline" disabled={page.next_offset == null} onClick={() => applyCriteria({ ...criteria, offset: page.next_offset! })}>{t("next")}</Button>
        </nav>}
      </div>}
    </section>
    <Dialog open={selected != null} onOpenChange={value => { if (!value) setSelected(null); }}>
      {selected && <DialogContent className="dataset-dialog dataset-surface dataset-workflow max-h-[90dvh] overflow-y-auto sm:max-w-2xl" onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus(); }}>
        <DialogTitle className="pr-6">{name(selected)}</DialogTitle>
        <DialogDescription>{t("previewDescription")}</DialogDescription>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ContributionStatus status={selected.status} />
        </div>
        <EditProposedLabelForm
          key={selected.id + ":" + selected.revision}
          contribution={selected}
          labels={labels}
          onSaved={updated => {
            setSelected(current => current && current.id === updated.id ? {
              ...current,
              proposed_label_id: updated.proposed_label_id,
              proposed_label_text: updated.proposed_label_text,
              revision: updated.revision,
            } : current);
            setAttempt(value => value + 1);
          }}
        />
        <PrivateContributionVideo key={selected.id} id={selected.id} rawRetentionState={selected.raw_retention_state} mimeType={selected.mime_type} autoLoad />
        <ContributionReviewFeedback contribution={selected} catalogWord={labels.find(label => label.id === selected.proposed_label_id)?.display_name} />
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline pt-3 text-xs text-cohere-body-muted">
          <span>{formatDuration(selected.duration_ms, locale)} · {selected.width} × {selected.height} · {formatFileSize(selected.size_bytes, locale)}</span>
          <Link href={"/contributions/" + selected.id} className="underline underline-offset-4">{t("technicalDetails")}</Link>
        </div>
      </DialogContent>}
    </Dialog>
  </div>;
}
