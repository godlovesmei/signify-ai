"use client";

import { useLocale, useTranslations } from "next-intl";
import { Activity, RefreshCw, Video } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { getLocaleConfig, type Locale } from "@/i18n/config";
import { cn } from "@/lib/utils";
import type { WordPredictionResponse } from "@/lib/words/wordApi";

export interface WordHistoryListProps {
  events: WordPredictionResponse[];
  loading: boolean;
  error: boolean;
  hasMore: boolean;
  onRefresh: () => void;
  onLoadMore: () => void;
  onContributeEvent: (event: WordPredictionResponse) => void;
}

export default function WordHistoryList({
  events,
  loading,
  error,
  hasMore,
  onRefresh,
  onLoadMore,
  onContributeEvent,
}: WordHistoryListProps) {
  const t = useTranslations("workspace.words");
  const locale = useLocale() as Locale;
  const intlLocale = getLocaleConfig(locale).intlLocale;

  return (
    <section aria-label={t("historyTitle")} className="flex min-h-0 flex-1 flex-col bg-cohere-canvas">
      <div className="flex items-center justify-between gap-2 border-b border-cohere-hairline px-4 py-3 sm:px-5 lg:px-6">
        <div className="flex items-center gap-2">
          <Activity className="size-3.5 text-cohere-body-muted" />
          <h3 className="font-mono text-[11px] uppercase tracking-[0.04em] text-cohere-body-muted">
            {t("historyTitle")}
          </h3>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={loading}
          onClick={onRefresh}
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          {t("historyRefresh")}
        </Button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 sm:px-5 lg:px-6">
        {error && (
          <p role="alert" className="py-4 text-xs text-[var(--color-error)]">
            {t("historyError")}
          </p>
        )}

        {!error && events.length === 0 && !loading && (
          <p className="py-8 text-center text-sm text-cohere-body-muted">{t("historyEmpty")}</p>
        )}

        {events.length > 0 && (
          <ul className="divide-y divide-cohere-hairline">
            {events.map((event) => {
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

              return (
                <li
                  key={event.event_id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] text-cohere-body-muted">
                        {formattedTime}
                      </span>
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 font-mono text-[10px] uppercase",
                          event.decision === "RECOGNIZED"
                            ? "bg-cohere-green text-white"
                            : event.decision === "UNRECOGNIZED"
                              ? "bg-cohere-primary text-[#ff8a70]"
                              : "bg-cohere-stone text-cohere-body-muted",
                        )}
                      >
                        {event.decision}
                      </span>
                      {event.replayed && (
                        <span className="rounded-sm border border-cohere-hairline px-1.5 py-0.5 font-mono text-[10px] text-cohere-body-muted">
                          {t("historyReplayed")}
                        </span>
                      )}
                    </div>

                    <div className="flex items-baseline gap-2">
                      <span className="truncate font-display text-lg text-cohere-ink">
                        {event.label ??
                          (event.decision === "UNRECOGNIZED"
                            ? t("unrecognizedEyebrow")
                            : event.reason ?? "INVALID_INPUT")}
                      </span>
                      {typeof event.confidence === "number" && (
                        <span className="font-mono text-xs tabular-nums text-cohere-body-muted">
                          {Math.round(event.confidence * 100)}%
                        </span>
                      )}
                    </div>
                  </div>

                  {canContribute && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => onContributeEvent(event)}
                    >
                      <Video className="size-3.5" />
                      {t("contributeWord")}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="py-4 text-center">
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
