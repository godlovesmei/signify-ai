"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { useSearchParams } from "next/navigation";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  Loader2,
  Maximize2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import WordReferenceVideo from "@/components/features/words/WordReferenceVideo";
import BisindoModeSwitcher from "@/components/layout/BisindoModeSwitcher";
import PageHeader from "@/components/layout/PageHeader";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Link, useRouter } from "@/i18n/navigation";
import {
  ALPHABET_LETTERS,
  createDefaultPracticeStats,
  getPracticeStats,
  type PracticeStats,
} from "@/lib/userData";
import { cn } from "@/lib/utils";
import {
  BISINDO_WORD_LABELS,
  WORD_CATEGORY_ORDER,
  categorizeBisindoWord,
  parseBisindoMode,
  type BisindoMode,
  type WordCategoryKey,
} from "@/lib/words/wordCatalog";
import {
  createDefaultWordPracticeStats,
  getWordPracticeStats,
  type WordPracticeStats,
} from "@/lib/words/wordPracticeData";

function ReferencePageInner() {
  const t = useTranslations("workspace.reference");
  const wordsT = useTranslations("workspace.words");
  const commonT = useTranslations("common");
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawMode = searchParams.get("mode") ?? searchParams.get("tab");
  const mode = parseBisindoMode(rawMode, "alphabet");

  // Alphabet stats
  const [alphabetStats, setAlphabetStats] = useState<PracticeStats>(
    createDefaultPracticeStats,
  );
  const [alphabetLoading, setAlphabetLoading] = useState(true);
  const [alphabetError, setAlphabetError] = useState(false);

  // Word stats
  const [wordStats, setWordStats] = useState<WordPracticeStats>(() =>
    createDefaultWordPracticeStats(BISINDO_WORD_LABELS),
  );
  const [wordLoading, setWordLoading] = useState(false);
  const [wordLoadedOnce, setWordLoadedOnce] = useState(false);
  const [wordError, setWordError] = useState(false);

  // Word catalog filtering & detail modal
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] =
    useState<WordCategoryKey>("all");
  const [detailWord, setDetailWord] = useState<string | null>(null);

  const loadAlphabetStats = useCallback(
    async ({ notify = false }: { notify?: boolean } = {}) => {
      setAlphabetLoading(true);
      setAlphabetError(false);
      try {
        setAlphabetStats(await getPracticeStats());
      } catch {
        setAlphabetError(true);
        if (notify) {
          toast.error(t("loadError"), {
            id: "reference-progress-load-error",
          });
        }
      } finally {
        setAlphabetLoading(false);
      }
    },
    [t],
  );

  const loadWordStats = useCallback(
    async ({ notify = false }: { notify?: boolean } = {}) => {
      setWordLoading(true);
      setWordError(false);
      try {
        setWordStats(
          await getWordPracticeStats({ labels: BISINDO_WORD_LABELS }),
        );
        setWordLoadedOnce(true);
      } catch {
        setWordError(true);
        if (notify) {
          toast.error(t("wordLoadError"), {
            id: "reference-word-progress-load-error",
          });
        }
      } finally {
        setWordLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void loadAlphabetStats();
  }, [loadAlphabetStats]);

  useEffect(() => {
    if (mode === "words" && !wordLoadedOnce && !wordLoading && !wordError) {
      void loadWordStats();
    }
  }, [loadWordStats, mode, wordError, wordLoadedOnce, wordLoading]);

  const handleModeChange = useCallback(
    (nextMode: BisindoMode) => {
      const target =
        nextMode === "words" ? "/reference?mode=words" : "/reference";
      router.replace(target, { scroll: false });
    },
    [router],
  );

  const categorizedWords = useMemo(
    () =>
      BISINDO_WORD_LABELS.map((label) => ({
        label,
        category: categorizeBisindoWord(label),
      })),
    [],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<WordCategoryKey, number> = {
      all: categorizedWords.length,
      greetings: 0,
      pronouns: 0,
      questions: 0,
      activities: 0,
      traits: 0,
      other: 0,
    };
    for (const item of categorizedWords) {
      counts[item.category] += 1;
    }
    return counts;
  }, [categorizedWords]);

  const filteredWords = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return categorizedWords.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (!normalized) return true;
      return item.label.toLowerCase().includes(normalized);
    });
  }, [categorizedWords, query, selectedCategory]);

  const activeTotals = useMemo(() => {
    const source = mode === "words" ? wordStats : alphabetStats;
    const totalAttempts = source.totalAttempts;
    const totalCorrect = source.correctAttempts;
    const accuracy =
      totalAttempts === 0
        ? 0
        : Math.round((totalCorrect / totalAttempts) * 100);
    return { totalAttempts, totalCorrect, accuracy };
  }, [alphabetStats, mode, wordStats]);

  const isLoading = mode === "words" ? wordLoading : alphabetLoading;
  const loadError = mode === "words" ? wordError : alphabetError;
  const practiceHref =
    mode === "words" ? "/practice?mode=words" : "/practice?mode=alphabet";

  const detailWordStats = detailWord
    ? (wordStats.byWord[detailWord] ?? { attempts: 0, correct: 0 })
    : null;
  const detailWordAccuracy =
    detailWordStats && detailWordStats.attempts > 0
      ? Math.round((detailWordStats.correct / detailWordStats.attempts) * 100)
      : 0;

  return (
    <div className="h-full overflow-y-auto bg-cohere-canvas text-cohere-ink">
      <div
        className="mx-auto w-full max-w-7xl p-4 md:p-8"
        style={{
          paddingBottom:
            "calc(2rem + var(--workspace-mobile-nav-offset, 0px))",
        }}
      >
        <PageHeader
          title={t("title")}
          description={
            mode === "words" ? t("descriptionWords") : t("description")
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {isLoading && (
                <Loader2
                  className="size-4 animate-spin text-cohere-slate"
                  aria-label={t("loading")}
                />
              )}
              {loadError && (
                <Button
                  type="button"
                  onClick={() =>
                    void (mode === "words"
                      ? loadWordStats({ notify: true })
                      : loadAlphabetStats({ notify: true }))
                  }
                  variant="outline"
                  size="sm"
                >
                  <RefreshCw className="size-4" aria-hidden="true" />
                  {commonT("retry")}
                </Button>
              )}
              <Button asChild>
                <Link href={practiceHref}>{t("practiceNow")}</Link>
              </Button>
            </div>
          }
          className="mb-6"
        />

        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <BisindoModeSwitcher
            mode={mode}
            onModeChange={handleModeChange}
            alphabetCount={ALPHABET_LETTERS.length}
            wordCount={BISINDO_WORD_LABELS.length}
            ariaLabel={t("switcherAria")}
            idPrefix="reference-mode"
          />
          {mode === "words" && (
            <p className="font-mono text-[11px] tabular-nums text-cohere-slate">
              {t("wordMastered", {
                count: Object.values(wordStats.byWord).filter(
                  (item) => item.attempts > 0,
                ).length,
                total: BISINDO_WORD_LABELS.length,
              })}
            </p>
          )}
        </div>

        <div className="mb-8 grid grid-cols-3 border border-cohere-hairline bg-cohere-canvas">
          {[
            [t("globalAccuracy"), `${activeTotals.accuracy}%`],
            [t("totalAttempts"), activeTotals.totalAttempts],
            [t("verifiedSigns"), activeTotals.totalCorrect],
          ].map(([label, value]) => (
            <div
              key={label}
              className="border-r border-cohere-hairline p-4 last:border-r-0 md:p-6"
            >
              <p className="text-mono-label text-[11px] text-cohere-slate">
                {label}
              </p>
              <p className="mt-3 text-[28px] leading-none tabular-nums text-cohere-ink sm:text-[32px]">
                {value}
              </p>
            </div>
          ))}
        </div>

        {mode === "alphabet" ? (
          <section className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
            {ALPHABET_LETTERS.map((letter) => {
              const letterStats = alphabetStats.byLetter[letter];
              const attempts = letterStats.attempts;
              const correct = letterStats.correct;
              const accuracy =
                attempts === 0 ? 0 : Math.round((correct / attempts) * 100);

              return (
                <article
                  key={letter}
                  className="group flex flex-col overflow-hidden rounded-sm border border-cohere-hairline bg-cohere-canvas transition-colors hover:bg-cohere-stone"
                >
                  <div className="relative aspect-square w-full overflow-hidden rounded-b-[22px] bg-cohere-stone">
                    <Image
                      src={`/alfabet/${letter}.jpg`}
                      alt={t("letterAlt", { letter })}
                      width={360}
                      height={360}
                      className="size-full object-cover grayscale transition-[filter] duration-300 group-hover:grayscale-0"
                      loading="lazy"
                    />
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    <div className="flex items-center justify-between gap-3">
                      <h2 className="font-display text-[32px] leading-none">
                        {letter}
                      </h2>
                      <span
                        className={cn(
                          "rounded-[30px] border px-2.5 py-1 text-[12px] tabular-nums",
                          accuracy >= 80
                            ? "border-cohere-green bg-cohere-pale-green text-cohere-green"
                            : "border-cohere-hairline text-cohere-slate",
                        )}
                      >
                        {accuracy}%
                      </span>
                    </div>
                    <div className="mt-4 h-1 w-full bg-cohere-hairline">
                      <motion.div
                        initial={{ width: 0 }}
                        whileInView={{ width: `${accuracy}%` }}
                        viewport={{ once: true }}
                        className="h-full bg-cohere-primary"
                      />
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <p className="text-[12px] text-cohere-slate">
                        {t("verified", { correct, attempts })}
                      </p>
                      <Link
                        href={`/practice?mode=alphabet&target=${letter}`}
                        aria-label={t("practiceLetterAria", { letter })}
                        className="inline-flex min-h-8 items-center gap-0.5 rounded-full border border-cohere-hairline bg-cohere-canvas px-2.5 text-[11px] font-medium text-cohere-ink transition-colors hover:border-cohere-ink/50 hover:bg-cohere-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                      >
                        <span>{t("practiceLetter")}</span>
                        <ArrowUpRight className="size-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          <div className="space-y-6">
            {/* Search & Category filters */}
            <div className="space-y-3 rounded-sm border border-cohere-hairline bg-cohere-stone/45 p-4">
              <div className="relative max-w-md">
                <Search
                  className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-cohere-body-muted"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  name="referenceWordSearch"
                  autoComplete="off"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("searchPlaceholder")}
                  aria-label={t("searchPlaceholder")}
                  className="min-h-11 w-full rounded-[10px] border border-cohere-hairline bg-cohere-canvas py-2 pr-10 pl-10 text-sm text-cohere-ink placeholder:text-cohere-body-muted focus-visible:border-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label={t("clearSearch")}
                    className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-cohere-body-muted transition-colors hover:bg-cohere-stone hover:text-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                  >
                    <X className="size-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label={t("categoryLabel")}
                >
                  {WORD_CATEGORY_ORDER.map((category) => {
                    const active = selectedCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setSelectedCategory(category)}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                          active
                            ? "border-cohere-coral bg-cohere-coral/15 text-cohere-ink dark:border-cohere-coral dark:bg-cohere-coral/20"
                            : "border-cohere-hairline bg-cohere-canvas text-cohere-body-muted hover:border-cohere-ink/40 hover:text-cohere-ink",
                        )}
                      >
                        <span>{wordsT(`vocabCategories.${category}`)}</span>
                        <span className="font-mono text-[10px] tabular-nums">
                          {categoryCounts[category]}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <span className="font-mono text-[11px] tabular-nums text-cohere-slate">
                  {t("showingCount", {
                    shown: filteredWords.length,
                    total: BISINDO_WORD_LABELS.length,
                  })}
                </span>
              </div>
            </div>

            {filteredWords.length === 0 ? (
              <div className="rounded-sm border border-dashed border-cohere-hairline bg-cohere-stone/30 py-14 text-center">
                <p className="text-sm text-cohere-body-muted">
                  {t("noResults")}
                </p>
              </div>
            ) : (
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {filteredWords.map(({ label, category }) => {
                  const itemStats = wordStats.byWord[label] ?? {
                    attempts: 0,
                    correct: 0,
                  };
                  const accuracy =
                    itemStats.attempts === 0
                      ? 0
                      : Math.round(
                          (itemStats.correct / itemStats.attempts) * 100,
                        );
                  const targetHref = `/practice?${new URLSearchParams({
                    mode: "words",
                    target: label,
                    from: "reference",
                  }).toString()}`;

                  return (
                    <article
                      key={label}
                      className="group flex flex-col overflow-hidden rounded-sm border border-cohere-hairline bg-cohere-canvas transition-colors hover:bg-cohere-stone/60"
                    >
                      <div className="relative overflow-hidden rounded-b-[18px] border-b border-cohere-hairline/70 bg-cohere-stone">
                        <WordReferenceVideo label={label} mode="card" />
                        <button
                          type="button"
                          onClick={() => setDetailWord(label)}
                          aria-label={t("openVideoDetail", { word: label })}
                          className="absolute top-2.5 right-2.5 inline-flex size-8 items-center justify-center rounded-full border border-white/20 bg-cohere-primary/75 text-white backdrop-blur-sm transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                        >
                          <Maximize2 className="size-3.5" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex flex-1 flex-col p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h2 className="truncate font-display text-xl leading-tight text-cohere-ink">
                              {label}
                            </h2>
                            <p className="mt-1 font-mono text-[10px] uppercase tracking-wide text-cohere-slate">
                              {wordsT(`vocabCategories.${category}`)}
                            </p>
                          </div>
                          <span
                            className={cn(
                              "shrink-0 rounded-[30px] border px-2.5 py-0.5 text-[11px] tabular-nums",
                              accuracy >= 80 && itemStats.attempts > 0
                                ? "border-cohere-green bg-cohere-pale-green text-cohere-green"
                                : "border-cohere-hairline text-cohere-slate",
                            )}
                          >
                            {accuracy}%
                          </span>
                        </div>

                        <div className="mt-4 h-1 w-full bg-cohere-hairline">
                          <div
                            className="h-full origin-left bg-cohere-primary transition-transform duration-300"
                            style={{
                              transform: `scaleX(${Math.max(0, Math.min(1, accuracy / 100))})`,
                            }}
                          />
                        </div>

                        <div className="mt-3 flex items-center justify-between gap-2 pt-1">
                          <p className="text-[12px] text-cohere-slate">
                            {t("verified", {
                              correct: itemStats.correct,
                              attempts: itemStats.attempts,
                            })}
                          </p>
                          <Link
                            href={targetHref}
                            aria-label={t("practiceWordAria", { word: label })}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full border border-cohere-hairline bg-cohere-canvas px-3 text-xs font-medium text-cohere-ink transition-colors hover:border-cohere-ink/50 hover:bg-cohere-stone focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
                          >
                            <span>{t("practiceWord")}</span>
                            <ArrowUpRight
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </section>
            )}
          </div>
        )}
      </div>

      {/* Expanded Word Reference Video Modal */}
      <Dialog
        open={detailWord !== null}
        onOpenChange={(open) => {
          if (!open) setDetailWord(null);
        }}
      >
        <DialogContent className="w-[calc(100vw-1.5rem)] max-w-xl overflow-hidden rounded-[16px] border border-cohere-hairline bg-cohere-canvas p-0 text-cohere-ink shadow-none">
          {detailWord && (
            <>
              <DialogHeader className="border-b border-cohere-hairline px-5 py-4 pr-12 text-left">
                <p className="font-mono text-[10px] uppercase tracking-wide text-cohere-slate">
                  {wordsT(
                    `vocabCategories.${categorizeBisindoWord(detailWord)}`,
                  )}
                </p>
                <DialogTitle className="font-display text-2xl leading-tight text-cohere-ink">
                  {detailWord}
                </DialogTitle>
                <DialogDescription className="text-xs leading-relaxed text-cohere-body-muted">
                  {t("videoDetailHint")}
                </DialogDescription>
              </DialogHeader>

              <div className="p-4 sm:p-5">
                <div className="overflow-hidden rounded-[14px] border border-cohere-hairline">
                  <WordReferenceVideo label={detailWord} mode="modal" />
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-cohere-slate">
                    {detailWordStats && (
                      <span>
                        {t("verified", {
                          correct: detailWordStats.correct,
                          attempts: detailWordStats.attempts,
                        })}{" "}
                        · <strong className="text-cohere-ink">{detailWordAccuracy}%</strong>
                      </span>
                    )}
                  </div>
                  <Button asChild size="sm">
                    <Link
                      href={`/practice?${new URLSearchParams({
                        mode: "words",
                        target: detailWord,
                        from: "reference",
                      }).toString()}`}
                      onClick={() => setDetailWord(null)}
                    >
                      {t("practiceWord")}
                      <ArrowUpRight className="size-4" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function ReferencePageContent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-cohere-canvas" />
      }
    >
      <ReferencePageInner />
    </Suspense>
  );
}
