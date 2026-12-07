"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@/i18n/navigation";
import { Check, Copy, Eye, Trash2, History, Loader2, RefreshCw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";
import WordHistoryList from "@/components/features/words/WordHistoryList";
import BisindoModeSwitcher from "@/components/layout/BisindoModeSwitcher";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import PageHeader from "@/components/layout/PageHeader";
import { cn } from "@/lib/utils";
import {
  clearHistoryEntries,
  getHistorySessions,
  removeHistorySession,
  type HistorySession,
} from "@/lib/userData";
import { wordApi, type WordPredictionResponse } from "@/lib/words/wordApi";
import { parseBisindoMode, type BisindoMode } from "@/lib/words/wordCatalog";
import { getLocaleConfig, type Locale } from "@/i18n/config";

function formatDate(iso: string, locale: string): string {
  const date = new Date(iso);
  return date.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function HistoryPageInner() {
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const t = useTranslations("workspace.history");
  const commonT = useTranslations("common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const mode = parseBisindoMode(searchParams.get("mode"), "alphabet");

  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [copiedSessionId, setCopiedSessionId] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Word recognition events state
  const [wordEvents, setWordEvents] = useState<WordPredictionResponse[]>([]);
  const [wordLoading, setWordLoading] = useState(false);
  const [wordLoadedOnce, setWordLoadedOnce] = useState(false);
  const [wordError, setWordError] = useState(false);
  const [wordNextOffset, setWordNextOffset] = useState<number | null>(null);

  const [confirmAction, setConfirmAction] = useState<
    | { type: "clearAll" }
    | { type: "deleteSession"; sessionId: string; dateLabel: string }
    | null
  >(null);

  const refreshSessions = useCallback(async ({
    notify = false,
  }: { notify?: boolean } = {}) => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const result = await getHistorySessions();
      setSessions(result.sessions);
      setPage(0);
      setHasMore(result.hasMore);
    } catch {
      setLoadError(true);
      if (notify) {
        toast.error(t("loadError"), {
          id: "history-load-error",
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  const loadWordEvents = useCallback(
    async (offset = 0, append = false) => {
      setWordLoading(true);
      setWordError(false);
      try {
        const result = await wordApi.listEvents(20, offset);
        setWordEvents((prev) => {
          if (!append) return result.items;
          const seen = new Set(prev.map((item) => item.event_id));
          return [
            ...prev,
            ...result.items.filter((item) => !seen.has(item.event_id)),
          ];
        });
        setWordNextOffset(result.next_offset);
        setWordLoadedOnce(true);
      } catch {
        setWordError(true);
      } finally {
        setWordLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void refreshSessions();
  }, [refreshSessions]);

  useEffect(() => {
    if (mode === "words" && !wordLoadedOnce && !wordLoading && !wordError) {
      void loadWordEvents(0, false);
    }
  }, [loadWordEvents, mode, wordError, wordLoadedOnce, wordLoading]);

  const handleModeChange = useCallback(
    (nextMode: BisindoMode) => {
      router.replace(
        nextMode === "words" ? "/history?mode=words" : "/history",
        { scroll: false },
      );
    },
    [router],
  );

  const handleContributeWordEvent = useCallback(
    (event: WordPredictionResponse) => {
      const params = new URLSearchParams({ returnTo: "/recognize?mode=words" });
      if (event.persisted !== false) {
        params.set("recognition_event_id", event.event_id);
      }
      const word = event.label ?? event.top_k[0]?.label;
      if (word?.trim()) {
        params.set("word", word.trim());
      }
      router.push(`/contributions/new?${params.toString()}`);
    },
    [router],
  );

  async function handleDeleteSession(sessionId: string) {
    const previous = sessions;
    setSessions((current) =>
      current.filter((session) => session.sessionId !== sessionId),
    );
    if (expandedSessionId === sessionId) setExpandedSessionId(null);
    try {
      await removeHistorySession(sessionId);
      toast.success(t("deleteSuccess"));
    } catch {
      setSessions(previous);
      toast.error(t("deleteError"));
    }
  }

  async function handleClearAll() {
    const previous = sessions;
    setSessions([]);
    setExpandedSessionId(null);
    try {
      await clearHistoryEntries();
      setHasMore(false);
      toast.success(t("clearSuccess"));
    } catch {
      setSessions(previous);
      toast.error(t("clearError"));
    }
  }

  async function handleLoadMore() {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = page + 1;
      const result = await getHistorySessions({ page: nextPage });
      setSessions((current) => [...current, ...result.sessions]);
      setPage(nextPage);
      setHasMore(result.hasMore);
    } catch {
      toast.error(t("loadMoreError"));
    } finally {
      setIsLoadingMore(false);
    }
  }

  async function copySessionText(session: HistorySession) {
    try {
      await navigator.clipboard.writeText(session.text.trim());
      setCopiedSessionId(session.sessionId);
      setTimeout(() => setCopiedSessionId(null), 1500);
    } catch {
      setCopiedSessionId(null);
    }
  }

  return (
    <div
      className="mx-auto w-full max-w-6xl p-4 md:p-8"
      style={{
        paddingBottom: "calc(2rem + var(--workspace-mobile-nav-offset, 0px))",
      }}
    >
      <PageHeader
        title={t("title")}
        description={
          mode === "words"
            ? t("wordSummary", { count: wordEvents.length })
            : t("summary", { count: sessions.length })
        }
        actions={
          mode === "alphabet" && sessions.length > 0 ? (
            <Button
              type="button"
              onClick={() => setConfirmAction({ type: "clearAll" })}
              variant="outline"
              size="sm"
              className="min-h-11 hover:text-cohere-error sm:min-h-9"
            >
              {t("clearAll")}
            </Button>
          ) : mode === "words" ? (
            <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-9">
              <Link href="/recognize?mode=words">{t("startWordRecognition")}</Link>
            </Button>
          ) : undefined
        }
        className="mb-6"
      />

      <div className="mb-8">
        <BisindoModeSwitcher
          mode={mode}
          onModeChange={handleModeChange}
          ariaLabel={t("switcherAria")}
          idPrefix="history-mode"
        />
      </div>

      {mode === "words" ? (
        !wordLoading && !wordError && wordEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[22px] border border-cohere-hairline bg-cohere-stone p-10 text-center md:p-14">
            <div className="mb-6 flex size-14 items-center justify-center rounded-sm bg-cohere-canvas">
              <History className="size-6 text-cohere-slate" aria-hidden="true" />
            </div>
            <h2 className="text-[32px] leading-[1.2]">{t("wordEmptyTitle")}</h2>
            <p className="mt-3 max-w-sm text-[16px] leading-[1.5] text-cohere-body-muted">
              {t("wordEmptyBody")}
            </p>
            <Button asChild className="mt-8 min-h-11">
              <Link href="/recognize?mode=words">{t("startWordRecognition")}</Link>
            </Button>
          </div>
        ) : (
          <WordHistoryList
            events={wordEvents}
            loading={wordLoading}
            error={wordError}
            hasMore={wordNextOffset !== null}
            defaultFilter="all"
            onRefresh={() => void loadWordEvents(0, false)}
            onLoadMore={() => {
              if (wordNextOffset !== null) {
                void loadWordEvents(wordNextOffset, true);
              }
            }}
            onContributeEvent={handleContributeWordEvent}
          />
        )
      ) : isLoading ? (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-72 items-center justify-center rounded-[22px] border border-cohere-hairline bg-cohere-stone"
        >
          <Loader2 className="size-5 animate-spin text-cohere-slate" aria-hidden="true" />
          <span className="sr-only">{t("loading")}</span>
        </div>
      ) : loadError ? (
        <div
          role="alert"
          className="flex min-h-72 flex-col items-center justify-center rounded-[22px] border border-cohere-hairline bg-cohere-stone p-6 text-center"
        >
          <p className="text-[16px] text-cohere-body-muted">{t("unavailable")}</p>
          <Button
            type="button"
            onClick={() => void refreshSessions({ notify: true })}
            variant="outline"
            className="mt-5 min-h-11 sm:min-h-10"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
            {commonT("retry")}
          </Button>
        </div>
      ) : sessions.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[22px] border border-cohere-hairline bg-cohere-stone p-10 text-center md:p-14">
          <div className="mb-6 flex size-14 items-center justify-center rounded-sm bg-cohere-canvas">
            <History className="size-6 text-cohere-slate" aria-hidden="true" />
          </div>
          <h2 className="text-[32px] leading-[1.2]">{t("emptyTitle")}</h2>
          <p className="mt-3 max-w-sm text-[16px] leading-[1.5] text-cohere-body-muted">
            {t("emptyBody")}
          </p>
          <Button asChild className="mt-8 min-h-11">
            <Link href="/recognize">{t("startTranslation")}</Link>
          </Button>
        </div>
      ) : (
        <div className="border-t border-cohere-hairline">
          {sessions.map((session) => {
            const isExpanded = expandedSessionId === session.sessionId;
            const confidence = Math.round(session.averageConfidence * 100);
            const formattedDate = formatDate(session.startedAt, localeConfig.intlLocale);

            return (
              <article
                key={session.sessionId}
                className="border-b border-cohere-hairline py-6 [content-visibility:auto] [contain-intrinsic-size:1px_180px]"
              >
                <div className="grid gap-4 lg:grid-cols-[1fr_auto] lg:items-start">
                  <div className="flex min-w-0 items-start gap-4">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-sm bg-cohere-stone text-cohere-ink">
                      <History className="size-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[18px] leading-[1.4]">{t("session", { date: formattedDate })}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] tabular-nums text-cohere-slate">
                        <span>{t("entries", { count: session.entryCount })}</span>
                        <span>{session.language}</span>
                        <span
                          className={
                            confidence >= 80
                              ? "text-cohere-green dark:text-emerald-300"
                              : "text-[var(--color-accent-text)]"
                          }
                        >
                          {t("confidenceValue", { value: confidence })}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      aria-label={t("copySession", { date: formattedDate })}
                      onClick={() => copySessionText(session)}
                      variant="secondary"
                      size="icon-sm"
                      className="size-11 sm:size-9"
                    >
                      {copiedSessionId === session.sessionId ? (
                        <Check className="size-4 text-cohere-green dark:text-emerald-300" aria-hidden="true" />
                      ) : (
                        <Copy className="size-4" aria-hidden="true" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      onClick={() => setExpandedSessionId(isExpanded ? null : session.sessionId)}
                      aria-expanded={isExpanded}
                      aria-label={t(isExpanded ? "collapseSession" : "expandSession", { date: formattedDate })}
                      variant="secondary"
                      size="icon-sm"
                      className="size-11 sm:size-9"
                    >
                      <Eye className="size-4" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          type: "deleteSession",
                          sessionId: session.sessionId,
                          dateLabel: formattedDate,
                        })
                      }
                      aria-label={t("deleteSession", { date: formattedDate })}
                      variant="secondary"
                      size="icon-sm"
                      className="size-11 text-cohere-error hover:text-cohere-error sm:size-9"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <div
                  className={cn(
                    "mt-5 rounded-sm bg-cohere-stone p-4 text-[16px] leading-[1.5] text-cohere-ink",
                    !isExpanded && "line-clamp-2"
                  )}
                >
                  {session.text || <span className="italic text-cohere-slate">{t("emptyTranscript")}</span>}
                </div>
              </article>
            );
          })}
          {hasMore && (
            <div className="flex justify-center py-8">
              <Button
                type="button"
                onClick={() => void handleLoadMore()}
                variant="outline"
                disabled={isLoadingMore}
                className="min-h-11 sm:min-h-10"
              >
                {isLoadingMore && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                {t("loadMore")}
              </Button>
            </div>
          )}
        </div>
      )}

      <Dialog
        open={confirmAction !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmAction(null);
        }}
      >
        <DialogContent className="max-w-[420px] rounded-lg border-cohere-hairline bg-cohere-canvas p-6 text-cohere-ink">
          <DialogHeader>
            <DialogTitle className="text-[20px] leading-[1.3]">
              {confirmAction?.type === "clearAll"
                ? t("confirmClearTitle")
                : t("confirmDeleteTitle")}
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-relaxed text-cohere-body-muted">
              {confirmAction?.type === "clearAll"
                ? t("confirmClearBody")
                : confirmAction
                  ? t("confirmDeleteBody", { date: confirmAction.dateLabel })
                  : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10"
              onClick={() => setConfirmAction(null)}
            >
              {commonT("cancel")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 border-cohere-error/50 text-cohere-error hover:bg-cohere-error/10 hover:text-cohere-error"
              onClick={() => {
                const action = confirmAction;
                setConfirmAction(null);
                if (!action) return;
                if (action.type === "clearAll") {
                  void handleClearAll();
                } else {
                  void handleDeleteSession(action.sessionId);
                }
              }}
            >
              {t("confirmDeleteAction")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function HistoryPageContent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-cohere-canvas" />
      }
    >
      <HistoryPageInner />
    </Suspense>
  );
}
