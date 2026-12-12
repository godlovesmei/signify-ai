"use client";

import { useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Plus, RefreshCw, Video } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { getLocaleConfig, type Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";
import type { WordPredictionResponse } from "@/lib/words/wordApi";

export type WordHistoryFilter = "recognized" | "all";

export interface WordHistoryListProps {
  events: WordPredictionResponse[];
  loading: boolean;
  error: boolean;
  hasMore: boolean;
  defaultFilter?: WordHistoryFilter;
  variant?: "card" | "panel";
  onRefresh: () => void;
  onLoadMore: () => void;
  onContributeEvent: (event: WordPredictionResponse) => void;
  onAddWord?: (word: string) => void;
}

export default function WordHistoryList({
  events,
  loading,
  error,
  hasMore,
  defaultFilter = "recognized",
  variant = "card",
  onRefresh,
  onLoadMore,
  onContributeEvent,
  onAddWord,
}: WordHistoryListProps) {
  const t = useTranslations("workspace.words");
  const locale = useLocale() as Locale;
  const intlLocale = getLocaleConfig(locale).intlLocale;
  const [filter, setFilter] = useState<WordHistoryFilter>(defaultFilter);

  const visibleEvents = useMemo(() => {
    if (filter === "all") return events;
    return events.filter((event) => event.decision === "RECOGNIZED");
  }, [events, filter]);

  const isPanel = variant === "panel";

  return (
    <section
      aria-label={t("historyTitle")}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-hidden",
        isPanel
          ? "bg-transparent"
          : "rounded-[16px] border border-cohere-hairline bg-cohere-canvas",
      )}
    >
      {/* Header with segmented filter pill */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-b border-cohere-hairline py-3",
          isPanel ? "px-3 sm:px-4 lg:px-5 xl:px-6" : "px-4",
        )}
      >
        <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-cohere-body-muted">
          {t("historyTitle")}
        </h2>

        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label={t("historyFilterAria")}
            className="inline-flex rounded-full border border-cohere-hairline bg-cohere-stone/70 p-0.5"
          >
            <button
              type="button"
              aria-pressed={filter === "recognized"}
              onClick={() => setFilter("recognized")}
              className={cn(
                "min-h-8 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                filter === "recognized"
                  ? "bg-cohere-canvas text-cohere-ink"
                  : "text-cohere-body-muted hover:text-cohere-ink",
              )}
            >
              {t("historyFilterRecognized")}
            </button>
            <button
              type="button"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
              className={cn(
                "min-h-8 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                filter === "all"
                  ? "bg-cohere-canvas text-cohere-ink"
                  : "text-cohere-body-muted hover:text-cohere-ink",
              )}
            >
              {t("historyFilterAll")}
            </button>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={loading}
            onClick={onRefresh}
            className="size-9 sm:size-8"
            aria-label={t("historyRefresh")}
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden="true" />
          </Button>
        </div>
      </div>

      {/* Hairline-divided session rows */}
      <div
        className={cn(
          "flex-1 overflow-y-auto overscroll-contain",
          isPanel
            ? "min-h-0 px-3 sm:px-4 lg:px-5 xl:px-6"
            : "max-h-[340px] px-4 lg:max-h-[380px]",
        )}
      >
        {error && (
          <p role="alert" className="py-4 text-xs text-[var(--color-error)]">
            {t("historyError")}
          </p>
        )}

        {!error && events.length === 0 && !loading && (
          <p className="py-8 text-center text-sm text-cohere-body-muted">
            {t("historyEmpty")}
          </p>
        )}

        {!error && events.length > 0 && visibleEvents.length === 0 && !loading && (
          <div className="flex flex-col items-center gap-2 py-7 text-center">
            <p className="text-xs text-cohere-body-muted">
              {t("historyNoRecognizedYet")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setFilter("all")}
            >
              {t("historyShowAllEvents", { count: events.length })}
            </Button>
          </div>
        )}

        {visibleEvents.length > 0 && (
          <ul className="divide-y divide-cohere-hairline">
            {visibleEvents.map((event) => {
              const timestamp = new Date(event.created_at);
              const formattedTime = Number.isNaN(timestamp.getTime())
                ? "—"
                : timestamp.toLocaleTimeString(intlLocale, {
                    hour12: false,
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  });
              const canContribute =
                event.decision === "RECOGNIZED" || event.decision === "UNRECOGNIZED";
              const recognizedWord =
                event.decision === "RECOGNIZED" ? event.label : null;

              return (
                <li
                  key={event.event_id}
                  className="flex items-center justify-between gap-3 py-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] tabular-nums text-cohere-muted">
                        {formattedTime}
                      </span>
                      <span className="truncate font-display text-base text-cohere-ink">
                        {event.label ??
                          (event.decision === "UNRECOGNIZED"
                            ? t("unrecognizedEyebrow")
                            : event.reason ?? "INVALID_INPUT")}
                      </span>
                      {event.decision === "RECOGNIZED" &&
                        typeof event.confidence === "number" && (
                          <span className="rounded-full bg-[var(--color-highlight-bg)] px-2 py-0.5 font-mono text-[10px] tabular-nums text-cohere-green dark:text-[#d5fbe3]">
                            {Math.round(event.confidence * 100)}%
                          </span>
                        )}
                      {event.decision === "UNRECOGNIZED" && (
                        <span className="rounded-full bg-cohere-coral/15 px-2 py-0.5 font-mono text-[10px] text-cohere-ink dark:text-[#ffad9b]">
                          {t("historyUncertainTag")}
                        </span>
                      )}
                      {event.decision === "INVALID_INPUT" && (
                        <span className="rounded-full bg-cohere-stone px-2 py-0.5 font-mono text-[10px] text-cohere-body-muted">
                          {t("historyInputTag")}
                        </span>
                      )}
                      {event.replayed && (
                        <span className="rounded-sm border border-cohere-hairline px-1.5 py-0.5 font-mono text-[10px] text-cohere-body-muted">
                          {t("historyReplayed")}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {recognizedWord && onAddWord && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => onAddWord(recognizedWord)}
                        aria-label={t("historyAddAgainAria", { word: recognizedWord })}
                      >
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span className="hidden sm:inline">{t("historyAddAgain")}</span>
                      </Button>
                    )}
                    {canContribute && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => onContributeEvent(event)}
                        aria-label={t("contributeWord")}
                        className="text-cohere-body-muted hover:text-cohere-ink"
                      >
                        <Video className="size-3.5" aria-hidden="true" />
                        <span className="sr-only sm:not-sr-only">
                          {t("historyContributeShort")}
                        </span>
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="py-3.5 text-center">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={loading}
              onClick={onLoadMore}
            >
              {t("historyLoadMore")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
