"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Grid2X2, Search, Video, X } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export type WordCategoryKey =
  | "all"
  | "greetings"
  | "pronouns"
  | "questions"
  | "activities"
  | "traits"
  | "other";

const LABEL_CATEGORY_MAP: Record<string, Exclude<WordCategoryKey, "all" | "other">> = {
  // Sapaan & Etika (7)
  "Apa Kabar": "greetings",
  Halo: "greetings",
  "Selamat Malam": "greetings",
  "Selamat Pagi": "greetings",
  "Selamat Siang": "greetings",
  "Selamat Sore": "greetings",
  "Terima Kasih": "greetings",

  // Kata Ganti (7)
  Dia: "pronouns",
  Kalian: "pronouns",
  Kami: "pronouns",
  Kamu: "pronouns",
  Kita: "pronouns",
  Mereka: "pronouns",
  Saya: "pronouns",

  // Pertanyaan (7)
  Apa: "questions",
  Bagaimana: "questions",
  Berapa: "questions",
  Dimana: "questions",
  Kapan: "questions",
  Kemana: "questions",
  Siapa: "questions",

  // Aktivitas (10)
  Belajar: "activities",
  Berdiri: "activities",
  Duduk: "activities",
  Makan: "activities",
  Mandi: "activities",
  Melihat: "activities",
  Membaca: "activities",
  Menulis: "activities",
  Minum: "activities",
  Tidur: "activities",

  // Sifat & Perasaan (9)
  Baik: "traits",
  Bingung: "traits",
  Marah: "traits",
  Pendek: "traits",
  Ramah: "traits",
  Sabar: "traits",
  Sedih: "traits",
  Senang: "traits",
  Tinggi: "traits",
};

const CATEGORY_ORDER: ReadonlyArray<Exclude<WordCategoryKey, "other">> = [
  "all",
  "greetings",
  "pronouns",
  "questions",
  "activities",
  "traits",
];

export function categorizeBisindoWord(label: string): Exclude<WordCategoryKey, "all"> {
  return LABEL_CATEGORY_MAP[label] ?? "other";
}

export interface WordVocabularyModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  labels: string[];
  activeTargetWord: string | null;
  onSelectTargetWord: (word: string | null) => void;
  onContributeMissing?: () => void;
}

export default function WordVocabularyModal({
  open,
  onOpenChange,
  labels,
  activeTargetWord,
  onSelectTargetWord,
  onContributeMissing,
}: WordVocabularyModalProps) {
  const t = useTranslations("workspace.words");
  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<WordCategoryKey>("all");

  const categorizedItems = useMemo(
    () =>
      labels.map((label) => ({
        label,
        category: categorizeBisindoWord(label),
      })),
    [labels],
  );

  const categoryCounts = useMemo(() => {
    const counts: Record<WordCategoryKey, number> = {
      all: categorizedItems.length,
      greetings: 0,
      pronouns: 0,
      questions: 0,
      activities: 0,
      traits: 0,
      other: 0,
    };
    for (const item of categorizedItems) {
      counts[item.category] += 1;
    }
    return counts;
  }, [categorizedItems]);

  const availableCategories = useMemo(() => {
    const base: WordCategoryKey[] = CATEGORY_ORDER.filter(
      (cat) => cat === "all" || categoryCounts[cat] > 0,
    );
    if (categoryCounts.other > 0) {
      base.push("other");
    }
    return base;
  }, [categoryCounts]);

  const filteredItems = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return categorizedItems.filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) {
        return false;
      }
      if (!normalized) return true;
      return item.label.toLowerCase().includes(normalized);
    });
  }, [categorizedItems, query, selectedCategory]);

  const handleSelectWord = (word: string) => {
    onSelectTargetWord(activeTargetWord === word ? null : word);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-1.5rem)] max-w-none flex-col gap-0 overflow-hidden rounded-[16px] border border-cohere-hairline bg-cohere-canvas p-0 text-cohere-ink shadow-none sm:max-h-[calc(100dvh-4rem)] sm:w-[680px] sm:max-w-[680px]"
        aria-label={t("vocabModalTitle", { count: labels.length })}
      >
        <DialogHeader className="shrink-0 border-b border-cohere-hairline px-5 py-4 pr-12 text-left sm:px-6 sm:py-5">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-sm border border-cohere-hairline bg-cohere-stone text-cohere-ink">
              <Grid2X2 className="size-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="font-display text-lg leading-snug text-cohere-ink sm:text-xl">
                {t("vocabModalTitle", { count: labels.length })}
              </DialogTitle>
              <DialogDescription className="mt-0.5 text-xs text-cohere-body-muted sm:text-sm">
                {t("vocabModalSubtitle")}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Search + Category filter bar */}
        <div className="shrink-0 space-y-3 border-b border-cohere-hairline bg-cohere-stone/45 px-5 py-3.5 sm:px-6">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-cohere-body-muted"
              aria-hidden="true"
            />
            <input
              type="search"
              name="vocabularySearch"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("vocabSearchPlaceholder")}
              aria-label={t("vocabSearchPlaceholder")}
              className="min-h-11 w-full rounded-[10px] border border-cohere-hairline bg-cohere-canvas py-2 pr-10 pl-10 text-sm text-cohere-ink placeholder:text-cohere-body-muted focus-visible:border-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t("vocabClearSearch")}
                className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-cohere-body-muted transition-colors hover:bg-cohere-stone hover:text-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("vocabCategoryLabel")}>
            {availableCategories.map((category) => {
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
                  <span>{t(`vocabCategories.${category}`)}</span>
                  <span className="font-mono text-[10px] tabular-nums opacity-85">
                    {categoryCounts[category]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Vocabulary Grid */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
          <div className="mb-3 flex items-center justify-between gap-2 text-xs text-cohere-body-muted">
            <span className="font-mono text-[11px] tabular-nums">
              {t("vocabShowingCount", {
                shown: filteredItems.length,
                total: labels.length,
              })}
            </span>
            {activeTargetWord && (
              <button
                type="button"
                onClick={() => onSelectTargetWord(null)}
                className="font-mono text-[11px] text-cohere-ink underline underline-offset-4 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus rounded-sm"
              >
                {t("vocabClearTarget")}
              </button>
            )}
          </div>

          {filteredItems.length === 0 ? (
            <div className="rounded-[12px] border border-dashed border-cohere-hairline py-10 text-center">
              <p className="text-sm text-cohere-body-muted">{t("vocabNoResults")}</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
              {filteredItems.map(({ label, category }) => {
                const isSelected = activeTargetWord === label;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => handleSelectWord(label)}
                    aria-pressed={isSelected}
                    className={cn(
                      "group flex min-h-14 flex-col items-start justify-between gap-1 rounded-[10px] border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
                      isSelected
                        ? "border-[#cfe3c9] bg-[var(--color-highlight-bg)] text-cohere-green dark:border-[#1e5a49] dark:text-[#d5fbe3]"
                        : "border-cohere-hairline bg-cohere-canvas text-cohere-ink hover:border-cohere-ink/50 hover:bg-cohere-stone/50",
                    )}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span className="font-display text-sm font-medium leading-tight">
                        {label}
                      </span>
                      {isSelected && <Check className="size-3.5 shrink-0" aria-hidden="true" />}
                    </div>
                    <span className="font-mono text-[10px] opacity-80">
                      {t(`vocabCategories.${category}`)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer note + Contribute handoff */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-cohere-hairline bg-cohere-stone/40 px-5 py-3.5 sm:px-6">
          <p className="text-xs text-cohere-body-muted">{t("vocabSelectHint")}</p>
          {onContributeMissing && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => {
                onOpenChange(false);
                onContributeMissing();
              }}
            >
              <Video className="size-3.5" aria-hidden="true" />
              {t("vocabContributeMissing")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
