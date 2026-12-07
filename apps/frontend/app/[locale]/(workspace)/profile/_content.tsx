"use client";

import { Link } from "@/i18n/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowRight,
  BookOpen,
  Clock3,
  History,
  Languages,
  LogOut,
  Mail,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  User,
  Volume2,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import BisindoModeSwitcher from "@/components/layout/BisindoModeSwitcher";
import PageHeader from "@/components/layout/PageHeader";
import { AutoAvatar } from "@/components/ui/AutoAvatar";
import { Button } from "@/components/ui/Button";
import {
  createDefaultPracticeStats,
  getHistorySessions,
  getPracticeStats,
  getTranslationHistoryTotals,
  type HistorySession,
  type PracticeStats,
} from "@/lib/userData";
import { wordApi, type WordPredictionResponse } from "@/lib/words/wordApi";
import { BISINDO_WORD_LABELS, type BisindoMode } from "@/lib/words/wordCatalog";
import {
  createDefaultWordPracticeStats,
  getWordPracticeStats,
  type WordPracticeStats,
} from "@/lib/words/wordPracticeData";
import {
  TEXT_SCALE_OPTIONS,
  useAccessibilityPrefs,
} from "@/hooks/useAccessibilityPrefs";
import { getAccountProfile } from "@/lib/accountData";
import { getLocaleConfig, localizePathname, type Locale } from "@/i18n/config";
import { createClient as createSupabaseClient } from "@/utils/supabase/client";

type ProfileState = {
  displayName: string;
  email: string;
  avatarUrl: string | null;
  id: string | null;
  createdAt: string | null;
  lastSignInAt: string | null;
  verified: boolean;
};

const FALLBACK_PROFILE: ProfileState = {
  displayName: "",
  email: "user@signify.ai",
  avatarUrl: null,
  id: null,
  createdAt: null,
  lastSignInAt: null,
  verified: false,
};

function formatUtcDate(value: string | null | undefined, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatUtcDateTime(value: string | null | undefined, locale: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(date);
}

function formatCompactId(value: string | null | undefined) {
  if (!value) return "—";
  if (value.length <= 12) return value;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

function describeTextScale(scale: number, formatter: Intl.NumberFormat) {
  const match = Object.entries(TEXT_SCALE_OPTIONS).find(([, value]) =>
    Math.abs(value - scale) < 0.001
  );
  const formatted = `${formatter.format(scale)}×`;
  return match ? `${match[0]} (${formatted})` : formatted;
}

function MetricTile({
  icon,
  label,
  value,
  helper,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  helper: string;
}) {
  return (
    <div className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-5">
      <div className="flex items-center gap-3 text-cohere-slate">
        <span className="flex size-10 items-center justify-center rounded-sm bg-cohere-stone">
          {icon}
        </span>
        <span className="text-mono-label text-[11px]">{label}</span>
      </div>
      <p className="mt-6 text-[40px] leading-none text-cohere-ink tabular-nums">{value}</p>
      <p className="mt-3 text-[13px] leading-[1.4] text-cohere-body-muted">{helper}</p>
    </div>
  );
}

function InfoRow({
  icon,
  label,
  value,
  subtle,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  subtle?: string;
}) {
  return (
    <div className="flex gap-4 border-t border-cohere-hairline pt-4">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-cohere-stone text-cohere-slate">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-mono-label text-[11px] text-cohere-slate">{label}</p>
        <p className="mt-1 break-words text-[14px] text-cohere-ink">{value}</p>
        {subtle && <p className="mt-1 text-[12px] text-cohere-slate">{subtle}</p>}
      </div>
    </div>
  );
}

function ShortcutButton({
  href,
  label,
  description,
  icon,
}: {
  href: string;
  label: string;
  description: string;
  icon: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex min-h-14 items-center gap-4 rounded-sm border border-cohere-hairline bg-cohere-canvas p-4 transition-colors hover:bg-cohere-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-cohere-stone text-cohere-ink">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] text-cohere-ink">{label}</span>
        <span className="block text-[12px] text-cohere-slate">{description}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-cohere-slate" aria-hidden="true" />
    </Link>
  );
}

function ActivityCardItem({
  session,
  locale,
  emptyTranscript,
  sessionLabel,
  framesLabel,
  confidenceLabel,
}: {
  session: HistorySession;
  locale: string;
  emptyTranscript: string;
  sessionLabel: (date: string) => string;
  framesLabel: (count: number) => string;
  confidenceLabel: (value: number) => string;
}) {
  const confidence = Math.round(session.averageConfidence * 100);
  const preview = session.text.trim() || emptyTranscript;
  const truncatedPreview =
    preview.length > 100 ? `${preview.slice(0, 100).trimEnd()}…` : preview;
  const date = formatUtcDateTime(session.endedAt, locale);

  return (
    <article className="border-t border-cohere-hairline py-5">
      <div className="flex items-start gap-4">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-cohere-stone text-cohere-slate">
          <History className="size-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <h3 className="text-[14px] text-cohere-ink">
              {sessionLabel(date)}
            </h3>
            <span className="rounded-[30px] border border-cohere-hairline px-2.5 py-1 text-[12px] text-cohere-slate">
              {session.language}
            </span>
          </div>
          <p className="mt-3 text-[14px] leading-[1.5] text-cohere-body-muted">{truncatedPreview}</p>
          <div className="mt-3 flex flex-wrap gap-4 text-[12px] tabular-nums text-cohere-slate">
            <span>{framesLabel(session.entryCount)}</span>
            <span>{confidenceLabel(confidence)}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

function LetterFocusRow({
  letter,
  attempts,
  maxAttempts,
  gestureLabel,
  detail,
}: {
  letter: string;
  attempts: number;
  maxAttempts: number;
  gestureLabel: string;
  detail: string;
}) {
  const width = maxAttempts === 0 ? 0 : Math.max(8, Math.round((attempts / maxAttempts) * 100));

  return (
    <div className="border-t border-cohere-hairline py-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <div
            className={
              letter.length > 1
                ? "flex h-12 max-w-[140px] shrink-0 items-center justify-center rounded-sm bg-cohere-primary px-3 text-xs font-medium text-white"
                : "flex size-12 shrink-0 items-center justify-center rounded-sm bg-cohere-primary text-[20px] text-white"
            }
          >
            <span className="truncate">{letter}</span>
          </div>
          <div className="min-w-0">
            <p className="text-[14px] text-cohere-ink">{gestureLabel}</p>
            <p className="text-[12px] tabular-nums text-cohere-slate">
              {detail}
            </p>
          </div>
        </div>
        <span className="shrink-0 text-[12px] text-cohere-slate tabular-nums">#{attempts}</span>
      </div>
      <div className="mt-4 h-1 overflow-hidden bg-cohere-hairline">
        <div
          className="h-full w-full origin-left bg-cohere-primary transition-transform duration-500"
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, width / 100))})` }}
        />
      </div>
    </div>
  );
}

export default function ProfilePageContent() {
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const t = useTranslations("workspace.profile");
  const commonT = useTranslations("common");
  const [mode, setMode] = useState<BisindoMode>("alphabet");
  const [profile, setProfile] = useState<ProfileState>(FALLBACK_PROFILE);
  const [practiceStats, setPracticeStats] = useState<PracticeStats>(
    createDefaultPracticeStats
  );
  const [wordPracticeStats, setWordPracticeStats] = useState<WordPracticeStats>(
    () => createDefaultWordPracticeStats(BISINDO_WORD_LABELS)
  );
  const [historySessions, setHistorySessions] = useState<HistorySession[]>([]);
  const [wordEvents, setWordEvents] = useState<WordPredictionResponse[]>([]);
  const [historyTotals, setHistoryTotals] = useState({
    sessionCount: 0,
    entryCount: 0,
  });
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const prefs = useAccessibilityPrefs();

  const loadProfile = useCallback(async ({
    notify = false,
  }: { notify?: boolean } = {}) => {
    setIsLoading(true);
    setLoadError(false);
    try {
      const [account, stats, history, totals, wordStats, recentWordEvents] =
        await Promise.all([
          getAccountProfile(),
          getPracticeStats(),
          getHistorySessions({ pageSize: 3 }),
          getTranslationHistoryTotals(),
          getWordPracticeStats({ labels: BISINDO_WORD_LABELS }).catch(() =>
            createDefaultWordPracticeStats(BISINDO_WORD_LABELS),
          ),
          wordApi.listEvents(3, 0).catch(() => ({ items: [], next_offset: null })),
        ]);

      setPracticeStats(stats);
      setWordPracticeStats(wordStats);
      setHistorySessions(history.sessions);
      setWordEvents(recentWordEvents.items);
      setHistoryTotals(totals);
      if (account) {
        setProfile({
          displayName: account.displayName,
          email: account.email,
          avatarUrl: account.avatarUrl,
          id: account.id,
          createdAt: account.createdAt,
          lastSignInAt: account.lastSignInAt,
          verified: account.verified,
        });
      }
    } catch {
      setLoadError(true);
      if (notify) {
        toast.error(t("loadError"), {
          id: "profile-analytics-load-error",
        });
      }
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const totalSessions = historyTotals.sessionCount;
  const totalEntries = historyTotals.entryCount;
  const activeStats = mode === "words" ? wordPracticeStats : practiceStats;
  const practiceAccuracy =
    activeStats.totalAttempts === 0
      ? 0
      : Math.round(
          (activeStats.correctAttempts / activeStats.totalAttempts) * 100
        );
  const topLetters = Object.entries(practiceStats.byLetter)
    .map(([letter, stats]) => ({
      letter,
      attempts: stats.attempts,
      correct: stats.correct,
      accuracy:
        stats.attempts === 0 ? 0 : Math.round((stats.correct / stats.attempts) * 100),
    }))
    .filter((item) => item.attempts > 0)
    .sort((a, b) => b.attempts - a.attempts || b.correct - a.correct)
    .slice(0, 4);
  const topWords = Object.entries(wordPracticeStats.byWord)
    .map(([word, stats]) => ({
      word,
      attempts: stats.attempts,
      correct: stats.correct,
      accuracy:
        stats.attempts === 0 ? 0 : Math.round((stats.correct / stats.attempts) * 100),
    }))
    .filter((item) => item.attempts > 0)
    .sort((a, b) => b.attempts - a.attempts || b.correct - a.correct)
    .slice(0, 4);
  const displayName = profile.displayName || t("fallbackName");

  const decimalFormatter = useMemo(
    () =>
      new Intl.NumberFormat(localeConfig.intlLocale, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    [localeConfig.intlLocale],
  );

  const percentFormatter = useMemo(
    () =>
      new Intl.NumberFormat(localeConfig.intlLocale, {
        style: "percent",
        maximumFractionDigits: 0,
      }),
    [localeConfig.intlLocale],
  );

  const accountRows = [
    {
      icon: <Mail className="h-4 w-4" aria-hidden="true" />,
      label: t("account.email"),
      value: profile.email,
      subtle: t("account.emailSubtle"),
    },
    {
      icon: <ShieldCheck className="h-4 w-4" aria-hidden="true" />,
      label: t("account.verification"),
      value: profile.verified ? t("account.verified") : t("account.pending"),
      subtle: profile.verified ? t("account.verifiedSubtle") : t("account.pendingSubtle"),
    },
    {
      icon: <Clock3 className="h-4 w-4" aria-hidden="true" />,
      label: t("account.memberSince"),
      value: formatUtcDate(profile.createdAt, localeConfig.intlLocale),
      subtle: t("account.memberSinceSubtle"),
    },
    {
      icon: <History className="h-4 w-4" aria-hidden="true" />,
      label: t("account.lastSignIn"),
      value: formatUtcDateTime(profile.lastSignInAt, localeConfig.intlLocale),
      subtle: t("account.lastSignInSubtle"),
    },
    {
      icon: <User className="h-4 w-4" aria-hidden="true" />,
      label: t("account.accountId"),
      value: formatCompactId(profile.id),
      subtle: t("account.accountIdSubtle"),
    },
    {
      icon: <Languages className="h-4 w-4" aria-hidden="true" />,
      label: t("primaryLanguage"),
      value: "BISINDO",
      subtle: t("account.translationTarget"),
    },
  ];

  const accessibilityRows = [
    {
      icon: <Sparkles className="h-4 w-4" aria-hidden="true" />,
      label: t("preferences.highContrast"),
      value: prefs.highContrast ? t("preferences.on") : t("preferences.off"),
    },
    {
      icon: <Target className="h-4 w-4" aria-hidden="true" />,
      label: t("preferences.textScale"),
      value: describeTextScale(prefs.textScale, decimalFormatter),
    },
    {
      icon: <TrendingUp className="h-4 w-4" aria-hidden="true" />,
      label: t("preferences.ttsSpeed"),
      value: `${decimalFormatter.format(prefs.ttsSpeed)}×`,
    },
    {
      icon: <Volume2 className="h-4 w-4" aria-hidden="true" />,
      label: t("preferences.ttsVolume"),
      value: percentFormatter.format(prefs.ttsVolume),
    },
  ];

  return (
    <div
      className="mx-auto w-full max-w-7xl space-y-12 p-4 md:p-8"
      style={{
        paddingBottom: "calc(2rem + var(--workspace-mobile-nav-offset, 0px))",
      }}
    >
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          isLoading ? (
            <span role="status" aria-label={t("loading")}>
              <Loader2 className="size-5 animate-spin text-cohere-slate" aria-hidden="true" />
            </span>
          ) : loadError ? (
            <Button
              type="button"
              onClick={() => void loadProfile({ notify: true })}
              variant="outline"
              size="sm"
              className="min-h-11 sm:min-h-9"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              {commonT("retry")}
            </Button>
          ) : undefined
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1.4fr_0.8fr]">
        <section className="rounded-[22px] border border-cohere-hairline bg-cohere-canvas p-6 md:p-8">
          <div className="flex flex-col gap-8 md:flex-row md:items-center">
            <AutoAvatar
              name={displayName}
              email={profile.email}
              avatarUrl={profile.avatarUrl}
              className="size-28 rounded-[22px] text-[40px]"
            />
            <div className="min-w-0 flex-1">
              <p className="text-mono-label text-[12px] text-cohere-slate">{t("operatorId")}</p>
              <h2 className="mt-3 font-display text-[44px] leading-none text-cohere-ink">
                {displayName}
              </h2>
              <p className="mt-3 text-[14px] text-cohere-slate">
                {t("syncStatus")}{" "}
                {practiceAccuracy >= 80
                  ? t("syncStates.optimized")
                  : practiceAccuracy >= 50
                    ? t("syncStates.nominal")
                    : t("syncStates.initializing")}
              </p>
            </div>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2">
            {accountRows.map((row) => (
              <InfoRow key={row.label} {...row} />
            ))}
          </div>
        </section>

        <div className="grid gap-5">
          <MetricTile
            icon={<Sparkles className="size-5" aria-hidden="true" />}
            label={t("metrics.precision")}
            value={`${practiceAccuracy}%`}
            helper={t("metrics.precisionHelper")}
          />
          <MetricTile
            icon={<Target className="size-5" aria-hidden="true" />}
            label={t("metrics.streak")}
            value={activeStats.currentStreak.toString()}
            helper={t("metrics.streakHelper")}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <BisindoModeSwitcher
          mode={mode}
          onModeChange={setMode}
          ariaLabel={t("switcherAria")}
          idPrefix="profile-mode"
          size="sm"
        />
      </div>

      <section>
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-mono-label text-[12px] text-cohere-slate">{t("analytics.label")}</p>
            <h2 className="mt-2 text-[32px] leading-[1.2]">
              {mode === "words" ? t("analytics.wordTitle") : t("analytics.title")}
            </h2>
          </div>
          <Link
            href={mode === "words" ? "/practice?mode=words" : "/practice"}
            className="inline-flex min-h-11 items-center rounded-sm px-1 text-[14px] text-cohere-blue underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
          >
            {t("analytics.openPractice")}
          </Link>
        </div>
        <div className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-5">
          {mode === "words" ? (
            <>
              {topWords.map((item) => (
                <LetterFocusRow
                  key={item.word}
                  letter={item.word}
                  attempts={item.attempts}
                  maxAttempts={Math.max(...topWords.map((entry) => entry.attempts), 1)}
                  gestureLabel={t("wordGesture", { word: item.word })}
                  detail={t("iterationsAccuracy", {
                    attempts: item.attempts,
                    accuracy: item.accuracy,
                  })}
                />
              ))}
              {topWords.length === 0 && (
                <p className="py-10 text-center text-[14px] text-cohere-slate">
                  {t("analytics.wordEmpty")}
                </p>
              )}
            </>
          ) : (
            <>
              {topLetters.map((item) => (
                <LetterFocusRow
                  key={item.letter}
                  letter={item.letter}
                  attempts={item.attempts}
                  maxAttempts={Math.max(...topLetters.map((letter) => letter.attempts), 1)}
                  gestureLabel={t("gesture", { letter: item.letter })}
                  detail={t("iterationsAccuracy", {
                    attempts: item.attempts,
                    accuracy: item.accuracy,
                  })}
                />
              ))}
              {topLetters.length === 0 && (
                <p className="py-10 text-center text-[14px] text-cohere-slate">
                  {t("analytics.empty")}
                </p>
              )}
            </>
          )}
        </div>
      </section>

      <div className="grid gap-8 lg:grid-cols-[1.4fr_0.8fr]">
        <section>
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-mono-label text-[12px] text-cohere-slate">{t("activity.label")}</p>
              <h2 className="mt-2 text-[32px] leading-[1.2]">{t("activity.title")}</h2>
            </div>
            <div className="text-right text-[12px] tabular-nums text-cohere-slate">
              {mode === "words" ? (
                <>
                  <p>{t("activity.wordTotalEvents", { count: wordEvents.length })}</p>
                  <Link
                    href="/history?mode=words"
                    className="mt-1 inline-block text-cohere-blue underline underline-offset-4"
                  >
                    {t("activity.openWordHistory")}
                  </Link>
                </>
              ) : (
                <>
                  <p>{t("activity.totalSessions", { count: totalSessions })}</p>
                  <p>{t("activity.totalFrames", { count: totalEntries })}</p>
                </>
              )}
            </div>
          </div>
          <div className="rounded-sm border border-cohere-hairline bg-cohere-canvas px-5">
            {mode === "words" ? (
              <>
                {wordEvents.slice(0, 3).map((event) => {
                  const formatted = new Date(event.created_at).toLocaleString(
                    localeConfig.intlLocale,
                    {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    },
                  );
                  const conf =
                    typeof event.confidence === "number"
                      ? Math.round(event.confidence * 100)
                      : 0;
                  const heading =
                    event.decision === "RECOGNIZED" && event.label
                      ? event.label
                      : event.decision === "INVALID_INPUT"
                        ? t("activity.wordDecisionInvalid")
                        : t("activity.wordDecisionUnrecognized");

                  return (
                    <article
                      key={event.event_id}
                      className="border-t border-cohere-hairline py-4 first:border-t-0"
                    >
                      <div className="flex items-start gap-4">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-sm bg-cohere-stone text-cohere-ink">
                          <History className="size-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-display text-[16px] text-cohere-ink">
                            {heading}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] tabular-nums text-cohere-slate">
                            <span>{formatted}</span>
                            {event.decision === "RECOGNIZED" && (
                              <span>{t("confidence", { value: conf })}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {wordEvents.length === 0 && (
                  <div className="py-12 text-center">
                    <History className="mx-auto size-8 text-cohere-slate" aria-hidden="true" />
                    <p className="mt-4 text-[14px] text-cohere-slate">
                      {t("activity.wordEmpty")}
                    </p>
                    <Button asChild variant="secondary" className="mt-4 min-h-11">
                      <Link href="/recognize?mode=words">
                        {t("activity.startWordRecognition")}
                      </Link>
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <>
                {historySessions.slice(0, 3).map((session) => (
                  <ActivityCardItem
                    key={session.sessionId}
                    session={session}
                    locale={localeConfig.intlLocale}
                    emptyTranscript={t("emptyTranscript")}
                    sessionLabel={(date) => t("session", { date })}
                    framesLabel={(count) => t("frames", { count })}
                    confidenceLabel={(value) => t("confidence", { value })}
                  />
                ))}
                {historySessions.length === 0 && (
                  <div className="py-12 text-center">
                    <History className="mx-auto size-8 text-cohere-slate" aria-hidden="true" />
                    <p className="mt-4 text-[14px] text-cohere-slate">{t("activity.empty")}</p>
                    <Button asChild variant="secondary" className="mt-4 min-h-11">
                      <Link href="/recognize">{t("initializeTranslate")}</Link>
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        <div className="space-y-8">
          <section>
            <p className="text-mono-label text-[12px] text-cohere-slate">{t("shortcuts.label")}</p>
            <div className="mt-4 space-y-3">
              <ShortcutButton
                href="/recognize"
                label={t("shortcuts.translate")}
                description={t("shortcuts.translateDescription")}
                icon={<Languages className="size-4" aria-hidden="true" />}
              />
              <ShortcutButton
                href="/history"
                label={t("shortcuts.history")}
                description={t("shortcuts.historyDescription")}
                icon={<History className="size-4" aria-hidden="true" />}
              />
              <ShortcutButton
                href="/reference"
                label={t("shortcuts.reference")}
                description={t("shortcuts.referenceDescription")}
                icon={<BookOpen className="size-4" aria-hidden="true" />}
              />
            </div>
          </section>

          <section>
            <p className="text-mono-label text-[12px] text-cohere-slate">{t("preferences.label")}</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              {accessibilityRows.map((row) => (
                <div key={row.label} className="rounded-sm border border-cohere-hairline bg-cohere-stone p-4">
                  <div className="text-cohere-slate">{row.icon}</div>
                  <p className="mt-3 text-[12px] text-cohere-slate">{row.label}</p>
                  <p className="mt-1 text-[14px] tabular-nums text-cohere-ink">{row.value}</p>
                </div>
              ))}
            </div>
          </section>

          <Button
            type="button"
            variant="outline"
            className="h-14 w-full text-cohere-error hover:text-cohere-error"
            onClick={async () => {
              setIsLoggingOut(true);
              try {
                const supabase = createSupabaseClient();
                await supabase.auth.signOut();
              } finally {
                window.location.href = localizePathname("/", locale);
              }
            }}
            disabled={isLoggingOut}
          >
            <LogOut className="size-4" aria-hidden="true" />
            {isLoggingOut ? t("signingOut") : commonT("signOut")}
          </Button>
        </div>
      </div>
    </div>
  );
}
