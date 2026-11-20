"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, Copy, Delete, Layers, Trash2 } from "lucide-react";

import TTSButton from "@/components/tts/TTSButton";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export interface WordPhraseBarProps {
  words: string[];
  isSpeaking: boolean;
  isTtsError: boolean;
  textScale?: number;
  onDeleteLast: () => void;
  onClearAll: () => void;
  onSpeak: () => void;
}

export default function WordPhraseBar({
  words,
  isSpeaking,
  isTtsError,
  textScale = 1,
  onDeleteLast,
  onClearAll,
  onSpeak,
}: WordPhraseBarProps) {
  const t = useTranslations("workspace.words");
  const [copied, setCopied] = useState(false);

  const sentence = words.join(" ");
  const isEmpty = words.length === 0;

  const handleCopy = async () => {
    if (!sentence) return;
    try {
      await navigator.clipboard.writeText(sentence);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable in restricted contexts.
    }
  };

  return (
    <section
      aria-label={t("phraseTitle")}
      className="border-y border-cohere-hairline bg-cohere-stone/45 p-4 sm:p-5 lg:p-6"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="size-3.5 text-cohere-body-muted" />
          <h3 className="font-mono text-[11px] uppercase tracking-[0.04em] text-cohere-body-muted">
            {t("phraseTitle")}
          </h3>
        </div>
        <span className="font-mono text-[11px] text-cohere-body-muted">
          {t("wordCount", { count: words.length })}
        </span>
      </div>

      <div className="rounded-sm border border-cohere-hairline bg-cohere-canvas p-3.5 sm:p-4">
        {/* Word tokens strip */}
        {isEmpty ? (
          <p className="mb-3 text-xs italic text-cohere-body-muted">{t("phraseEmpty")}</p>
        ) : (
          <ul className="mb-3 flex flex-wrap gap-1.5">
            {words.map((word, index) => {
              const isLatest = index === words.length - 1;
              return (
                <li
                  key={`${word}-${index}`}
                  className={cn(
                    "inline-flex items-center rounded-sm border px-2.5 py-1 text-xs font-medium transition-colors",
                    isLatest
                      ? "border-cohere-primary bg-cohere-primary text-white dark:border-cohere-ink dark:bg-cohere-ink dark:text-cohere-canvas"
                      : "border-cohere-hairline bg-cohere-stone text-cohere-ink",
                  )}
                >
                  {word}
                </li>
              );
            })}
          </ul>
        )}

        {/* Composed phrase */}
        <p
          aria-live="polite"
          className={cn(
            "min-h-[2.25rem] break-words border-t border-cohere-hairline pt-2.5 leading-relaxed",
            isEmpty ? "text-xs text-cohere-body-muted" : "font-medium text-cohere-ink",
          )}
          style={
            !isEmpty
              ? { fontSize: `${Math.max(1, Math.min(1.4, 1.125 * textScale))}rem` }
              : undefined
          }
        >
          {isEmpty ? t("phraseHint") : sentence}
        </p>

        {/* Actions */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isEmpty}
              onClick={onDeleteLast}
              aria-label={t("deleteLastWord")}
            >
              <Delete className="size-3.5" />
              {t("deleteLastWord")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={isEmpty}
              onClick={onClearAll}
              aria-label={t("clearPhrase")}
            >
              <Trash2 className="size-3.5" />
              {t("clearPhrase")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={isEmpty}
              onClick={() => void handleCopy()}
              aria-label={t("copyPhrase")}
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {t(copied ? "copiedPhrase" : "copyPhrase")}
            </Button>
          </div>

          <TTSButton
            sentence={sentence}
            isSpeaking={isSpeaking}
            hasError={isTtsError}
            onSpeak={onSpeak}
            size="compact"
          />
        </div>
      </div>
    </section>
  );
}
