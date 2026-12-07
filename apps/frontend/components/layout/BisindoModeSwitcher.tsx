"use client";

import { useCallback, useMemo, type KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import type { BisindoMode } from "@/lib/words/wordCatalog";

interface BisindoModeSwitcherProps {
  mode: BisindoMode;
  onModeChange: (mode: BisindoMode) => void;
  ariaLabel?: string;
  alphabetCount?: number;
  wordCount?: number;
  idPrefix?: string;
  size?: "sm" | "md";
  className?: string;
}

const SPRING = { stiffness: 420, damping: 38 };

export default function BisindoModeSwitcher({
  mode,
  onModeChange,
  ariaLabel,
  alphabetCount,
  wordCount,
  idPrefix = "bisindo-mode",
  size = "md",
  className,
}: BisindoModeSwitcherProps) {
  const t = useTranslations("workspace.modeSwitcher");
  const reduceMotion = useReducedMotion();

  const items = useMemo<
    ReadonlyArray<{
      key: BisindoMode;
      label: string;
      count?: number;
    }>
  >(
    () => [
      { key: "alphabet", label: t("alphabet"), count: alphabetCount },
      { key: "words", label: t("words"), count: wordCount },
    ],
    [alphabetCount, t, wordCount],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        const nextIndex = (index + (event.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
        const nextMode = items[nextIndex]?.key;
        if (nextMode) {
          onModeChange(nextMode);
          const nextEl = document.getElementById(`${idPrefix}-tab-${nextMode}`);
          nextEl?.focus();
        }
      } else if (event.key === "Home") {
        event.preventDefault();
        onModeChange("alphabet");
        document.getElementById(`${idPrefix}-tab-alphabet`)?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        onModeChange("words");
        document.getElementById(`${idPrefix}-tab-words`)?.focus();
      }
    },
    [idPrefix, items, onModeChange],
  );

  return (
    <div
      role="tablist"
      aria-label={ariaLabel ?? t("ariaLabel")}
      className={cn(
        "inline-flex items-center rounded-full border border-cohere-hairline bg-cohere-stone p-1",
        className,
      )}
    >
      {items.map((item, index) => {
        const active = mode === item.key;
        return (
          <button
            key={item.key}
            id={`${idPrefix}-tab-${item.key}`}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => {
              if (!active) onModeChange(item.key);
            }}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative isolate inline-flex items-center justify-center gap-1.5 rounded-full font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
              size === "sm"
                ? "min-h-10 px-3 text-xs sm:min-h-8 sm:px-3"
                : "min-h-11 px-3.5 text-xs sm:min-h-9 sm:px-4 sm:text-sm",
              active
                ? "text-white dark:text-cohere-canvas"
                : "text-cohere-body-muted hover:text-cohere-ink",
            )}
          >
            {active && (
              <motion.span
                layoutId={reduceMotion ? undefined : `${idPrefix}-active-pill`}
                transition={reduceMotion ? { duration: 0 } : SPRING}
                aria-hidden="true"
                className="absolute inset-0 z-0 rounded-full bg-cohere-primary dark:bg-cohere-ink"
              />
            )}
            <span className="relative z-10 whitespace-nowrap">{item.label}</span>
            {typeof item.count === "number" && (
              <span
                className={cn(
                  "relative z-10 rounded-full px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums",
                  active
                    ? "bg-white/20 text-white dark:bg-black/15 dark:text-cohere-canvas"
                    : "bg-cohere-canvas text-cohere-ink/75",
                )}
              >
                {item.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
