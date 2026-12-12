"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  Check,
  Copy,
  Delete,
  Square,
  Trash2,
  Volume2,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";

export interface WordPhraseBarProps {
  words: string[];
  isSpeaking: boolean;
  isTtsError: boolean;
  textScale?: number;
  variant?: "card" | "panel";
  onRemoveAt?: (index: number) => void;
  onDeleteLast: () => void;
  onClearAll: () => void;
  onSpeak: () => void;
  onStopSpeaking?: () => void;
}

export default function WordPhraseBar({
  words,
  isSpeaking,
  isTtsError,
  textScale = 1,
  variant = "card",
  onRemoveAt,
  onDeleteLast,
  onClearAll,
  onSpeak,
  onStopSpeaking,
}: WordPhraseBarProps) {
  const t = useTranslations("workspace.words");
  const [copied, setCopied] = useState(false);

  const sentence = words.join(" ");
  const isEmpty = words.length === 0;

  const chipFontRem = Math.max(1.05, Math.min(1.65, 1.28 * textScale));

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

  const handleSpeakToggle = () => {
    if (isSpeaking && onStopSpeaking) {
      onStopSpeaking();
      return;
    }
    onSpeak();
  };

  const isPanel = variant === "panel";

  return (
    <section
      aria-label={t("phraseTitle")}
      className={cn(
        isPanel
          ? "w-full"
          : "rounded-[16px] border border-cohere-hairline bg-cohere-stone/70 p-4 sm:p-5",
      )}
    >
      {/* Header */}
      <div className="mb-2.5 flex items-center justify-between gap-2 sm:mb-3">
        <h2 className="font-mono text-[11px] uppercase tracking-[0.06em] text-cohere-body-muted">
          {t("phraseTitle")}
        </h2>
        <span className="rounded-full border border-cohere-hairline bg-cohere-canvas px-2.5 py-0.5 font-mono text-[11px] tabular-nums text-cohere-ink">
          {t("wordCount", { count: words.length })}
        </span>
      </div>

      {/* Main Phrase Surface */}
      <div
        className={cn(
          "flex flex-col justify-between gap-3 rounded-[12px] border border-cohere-hairline bg-cohere-canvas p-3.5 sm:p-4",
          isPanel ? "min-h-[88px] sm:min-h-[96px]" : "min-h-[118px]",
        )}
      >
        {isEmpty ? (
          <div className="my-auto space-y-1">
            <p className="font-display text-lg leading-snug text-cohere-body-muted">
              {t("phraseEmpty")}
            </p>
            <p className="text-xs text-cohere-muted">{t("phraseHint")}</p>
          </div>
        ) : (
          <>
            <ul className="flex flex-wrap gap-2" aria-label={t("phraseChipsAria")}>
              {words.map((word, index) => {
                const isLatest = index === words.length - 1;
                return (
                  <li
                    key={`${word}-${index}`}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-[10px] border py-1 pr-2 pl-3 transition-colors",
                      isLatest
                        ? "border-[#cfe3c9] bg-[var(--color-highlight-bg)] text-cohere-green dark:border-[#1e5a49] dark:text-[#d5fbe3]"
                        : "border-cohere-hairline bg-cohere-stone/65 text-cohere-ink",
                    )}
                  >
                    <span
                      className="font-display leading-tight tracking-[-0.01em]"
                      style={{ fontSize: `${chipFontRem}rem` }}
                    >
                      {word}
                    </span>
                    {onRemoveAt && (
                      <button
                        type="button"
                        onClick={() => onRemoveAt(index)}
                        aria-label={t("removeWordAria", { word })}
                        className="flex size-7 items-center justify-center rounded-full opacity-75 transition-opacity hover:bg-black/10 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:size-6 dark:hover:bg-white/10"
                      >
                        <X className="size-3" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cohere-hairline pt-2.5">
              <p
                aria-live="polite"
                className="min-w-0 flex-1 break-words text-sm text-cohere-body-muted"
              >
                <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-cohere-muted">
                  {t("phraseSentencePrefix")}{" "}
                </span>
                <span className="font-medium text-cohere-ink">{sentence}</span>
              </p>

              {isSpeaking && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-highlight-bg)] px-2.5 py-0.5 font-mono text-[10px] text-cohere-green dark:text-[#d5fbe3]">
                  <span className="size-1.5 animate-pulse rounded-full bg-current" />
                  {t("speakingNow")}
                </span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Actions */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={isEmpty && !isSpeaking}
            onClick={handleSpeakToggle}
            className={cn(
              "min-h-11 sm:min-h-9",
              isTtsError && !isSpeaking && "ring-1 ring-[var(--color-error)]",
            )}
          >
            {isSpeaking ? (
              <>
                <Square className="size-3.5 fill-current" aria-hidden="true" />
                {t("stopSpeaking")}
              </>
            ) : (
              <>
                <Volume2 className="size-4" aria-hidden="true" />
                {t("speakPhrase")}
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isEmpty}
            onClick={() => void handleCopy()}
            aria-label={t("copyPhrase")}
            className="min-h-11 rounded-full sm:min-h-9"
          >
            {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
            {t(copied ? "copiedPhrase" : "copyPhrase")}
          </Button>
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={isEmpty}
            onClick={onDeleteLast}
            aria-label={t("deleteLastWord")}
            className="min-h-11 sm:min-h-9"
          >
            <Delete className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t("undoWordShort")}</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={isEmpty}
            onClick={onClearAll}
            aria-label={t("clearPhrase")}
            className="min-h-11 sm:min-h-9"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t("clearPhraseShort")}</span>
          </Button>
        </div>
      </div>
    </section>
  );
}
