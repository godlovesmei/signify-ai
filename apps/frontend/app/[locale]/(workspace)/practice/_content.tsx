"use client";

import { Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import AlphabetPracticeView from "@/components/features/practice/AlphabetPracticeView";
import WordPracticeView from "@/components/features/practice/WordPracticeView";
import BisindoModeSwitcher from "@/components/layout/BisindoModeSwitcher";
import { useRouter } from "@/i18n/navigation";
import { ALPHABET_LETTERS } from "@/lib/userData";
import {
  BISINDO_WORD_LABELS,
  parseBisindoMode,
  resolveAlphabetLetter,
  resolveWordLabel,
  type BisindoMode,
} from "@/lib/words/wordCatalog";
import { resolveWordPracticeSource } from "@/lib/words/wordPracticeData";

function PracticeWorkspaceInner() {
  const t = useTranslations("workspace.practice");
  const router = useRouter();
  const searchParams = useSearchParams();

  const mode = parseBisindoMode(searchParams.get("mode"), "alphabet");
  const rawTarget = searchParams.get("target");
  const alphabetTarget = resolveAlphabetLetter(rawTarget);
  const wordTarget = resolveWordLabel(rawTarget, BISINDO_WORD_LABELS);
  const practiceSource = resolveWordPracticeSource(searchParams.get("from"));

  const handleModeChange = useCallback(
    (nextMode: BisindoMode) => {
      const target =
        nextMode === "words" ? "/practice?mode=words" : "/practice";
      router.replace(target, { scroll: false });
    },
    [router],
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-cohere-canvas text-cohere-ink">
      <h1 className="sr-only">{t("title")}</h1>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-cohere-hairline bg-cohere-canvas px-4 py-2.5 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <p className="text-mono-label text-[11px] text-cohere-slate">
            {t("modeEyebrow")}
          </p>
          <p className="truncate text-xs text-cohere-body-muted sm:text-sm">
            {mode === "words" ? t("wordsHint") : t("alphabetHint")}
          </p>
        </div>
        <BisindoModeSwitcher
          mode={mode}
          onModeChange={handleModeChange}
          alphabetCount={ALPHABET_LETTERS.length}
          wordCount={BISINDO_WORD_LABELS.length}
          ariaLabel={t("switcherAria")}
          idPrefix="practice-mode"
          size="sm"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === "words" ? (
          <WordPracticeView
            key={`words:${wordTarget ?? "auto"}`}
            initialTarget={wordTarget}
            practiceSource={practiceSource}
          />
        ) : (
          <AlphabetPracticeView
            key={`alphabet:${alphabetTarget ?? "auto"}`}
            initialTarget={alphabetTarget}
          />
        )}
      </div>
    </div>
  );
}

export default function PracticePageContent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-cohere-canvas" />
      }
    >
      <PracticeWorkspaceInner />
    </Suspense>
  );
}
