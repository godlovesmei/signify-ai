"use client";

import { useEffect, useRef, useState } from "react";
import { Delete, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";

export interface DeleteControlsProps {
  onDeleteLast: () => void;
  onClearAll: () => void;
  disabled?: boolean;
  size?: "default" | "compact";
}

export default function DeleteControls({
  onDeleteLast,
  onClearAll,
  disabled = false,
  size = "default",
}: DeleteControlsProps) {
  const t = useTranslations("workspace.translate");
  const shouldReduceMotion = useReducedMotion();
  const [confirming, setConfirming] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!confirming) return;
    timerRef.current = setTimeout(() => setConfirming(false), 3000);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [confirming]);

  useEffect(() => {
    if (!disabled) return;
    const id = setTimeout(() => setConfirming(false), 0);
    return () => clearTimeout(id);
  }, [disabled]);

  function handleClearClick() {
    if (disabled) return;
    if (confirming) {
      onClearAll();
      setConfirming(false);
    } else {
      setConfirming(true);
    }
  }

  const isCompact = size === "compact";

  return (
    <div className="flex items-center gap-2" role="group" aria-label={t("deleteControls")}>
      <button
        type="button"
        aria-label={t("deleteLast")}
        onClick={onDeleteLast}
        disabled={disabled}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-[30px] border border-[var(--cohere-hairline)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
          isCompact ? "h-9 w-9 sm:h-8 sm:w-8" : "h-11 w-11 sm:h-9 sm:w-9",
          "bg-[var(--cohere-stone)] text-[var(--cohere-ink)]",
          "hover:bg-[var(--cohere-hairline)]",
          disabled && "opacity-30 cursor-not-allowed"
        )}
      >
        <Delete className="size-4" aria-hidden="true" />
      </button>

      <button
        type="button"
        aria-label={confirming ? t("confirmClear") : t("clearSentence")}
        onClick={handleClearClick}
        disabled={disabled}
        className={cn(
          "relative flex shrink-0 items-center justify-center whitespace-nowrap rounded-[30px] border border-[var(--cohere-hairline)] px-3.5 font-sans font-medium transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus",
          isCompact ? "h-9 sm:h-8" : "h-11 sm:h-9",
          disabled && "opacity-30 cursor-not-allowed",
          confirming 
            ? "border-[var(--cohere-error)] bg-cohere-canvas text-[var(--cohere-error)]" 
            : "bg-[var(--cohere-stone)] text-[var(--cohere-ink)] hover:bg-[var(--cohere-hairline)]"
        )}
      >
        <AnimatePresence mode="wait">
          {confirming ? (
            <motion.div
              key="confirming"
              initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: shouldReduceMotion ? 1 : 0.95 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.15 }}
              className="flex items-center gap-1.5 whitespace-nowrap"
            >
              <X className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="text-xs whitespace-nowrap">{t("confirmClear")}</span>
            </motion.div>
          ) : (
            <motion.div
              key="idle"
              initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: shouldReduceMotion ? 1 : 0.95 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.15 }}
              className="flex items-center gap-1.5 whitespace-nowrap"
            >
              <X className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="text-xs whitespace-nowrap">{t("clearSentence")}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </button>
    </div>
  );
}
