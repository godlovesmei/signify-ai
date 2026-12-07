"use client";

import { Suspense, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import TranslatePageContent from "@/app/[locale]/(workspace)/translate/_content";
import WordsPageContent from "@/app/[locale]/(workspace)/words/_content";
import BisindoModeSwitcher from "@/components/layout/BisindoModeSwitcher";
import { useRouter } from "@/i18n/navigation";
import { ALPHABET_LETTERS } from "@/lib/userData";
import {
  BISINDO_WORD_LABELS,
  parseBisindoMode,
  type BisindoMode,
} from "@/lib/words/wordCatalog";

function RecognizeWorkspaceInner() {
  const t = useTranslations("workspace.recognize");
  const router = useRouter();
  const searchParams = useSearchParams();
  const mode = parseBisindoMode(searchParams.get("mode"), "alphabet");

  const handleModeChange = useCallback(
    (nextMode: BisindoMode) => {
      const target =
        nextMode === "words" ? "/recognize?mode=words" : "/recognize";
      router.replace(target, { scroll: false });
    },
    [router],
  );

  return (
    <div className="flex h-full flex-col overflow-hidden bg-cohere-canvas text-cohere-ink">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-cohere-hairline bg-cohere-canvas px-4 py-2.5 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <p className="text-mono-label text-[11px] text-cohere-slate">
            {t("eyebrow")}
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
          idPrefix="recognize-mode"
          size="sm"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {mode === "words" ? (
          <WordsPageContent key="words" embedded />
        ) : (
          <TranslatePageContent key="alphabet" embedded />
        )}
      </div>
    </div>
  );
}

export default function RecognizePageContent() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full items-center justify-center bg-cohere-canvas" />
      }
    >
      <RecognizeWorkspaceInner />
    </Suspense>
  );
}
