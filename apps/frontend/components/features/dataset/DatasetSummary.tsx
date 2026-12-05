import { useLocale, useTranslations } from "next-intl";
import { CheckCircle2, Clock3, FileVideo, XCircle } from "lucide-react";
import type { ContributionSummary } from "@/lib/dataset/types";

const metrics = [
  { key: "total", title: "totalContributions", note: "totalNote", curatorNote: "totalNote", Icon: FileVideo },
  { key: "PENDING", title: "status.PENDING", note: "pendingNote", curatorNote: "curationPendingNote", Icon: Clock3 },
  { key: "APPROVED", title: "status.APPROVED", note: "approvedNote", curatorNote: "curationApprovedNote", Icon: CheckCircle2 },
  { key: "REJECTED", title: "status.REJECTED", note: "rejectedNote", curatorNote: "curationRejectedNote", Icon: XCircle },
] as const;

export default function DatasetSummary({ counts, curator = false }: { counts: ContributionSummary | null; curator?: boolean }) {
  const t = useTranslations("workspace.contributions");
  const numbers = new Intl.NumberFormat(useLocale());
  return <section aria-label={t(curator ? "curationSummary" : "summaryLabel")}
    className={"grid gap-2 sm:gap-3 " + (curator ? "grid-cols-3" : "grid-cols-2 lg:grid-cols-4")}>
    {metrics.filter(metric => !curator || metric.key !== "total").map(({ key, title, note, curatorNote, Icon }) =>
      <article key={key} className="flex min-w-0 flex-col rounded-sm border border-cohere-hairline bg-cohere-stone/35 px-3 py-2 sm:p-4">
        <div className="flex items-start justify-between gap-2 max-sm:flex-1">
          <h2 className="text-xs leading-snug text-cohere-body-muted sm:text-sm">{t(title)}</h2>
          <span data-dataset-tone={key} className="hidden shrink-0 rounded-full p-1.5 sm:inline-flex">
            <Icon className="size-4" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-1 text-2xl tabular-nums">{counts ? numbers.format(counts[key]) : "—"}</p>
        <p className="mt-1 hidden text-sm leading-5 text-cohere-body-muted sm:block">{t(curator ? curatorNote : note)}</p>
      </article>)}
  </section>;
}
