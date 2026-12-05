"use client";

import { useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import {
  Check,
  Copy,
  Share2,
  Volume2,
  Download,
  Activity,
} from "lucide-react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { getLocaleConfig, type Locale } from "@/i18n/config";

/* ═══════════════════════════════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════════════════════════════ */

export interface TranscriptEntry {
  id: string;
  text: string;
  confidence: number;
  timestamp: Date;
  language: string;
}

export interface PredictionDisplayProps {
  transcript: TranscriptEntry[];
  onSpeakEntry?: (text: string) => void;
}

/* ═══════════════════════════════════════════════════════════════════════════
   SUB-COMPONENTS
   ═══════════════════════════════════════════════════════════════════════════ */

function TechnicalLabel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "font-mono text-[10px] uppercase tracking-normal text-cohere-muted sm:text-[11px]",
        className
      )}
    >
      {children}
    </span>
  );
}

function ConfidenceIndicator({ value }: { value: number }) {
  const shouldReduceMotion = useReducedMotion();
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <div className="relative h-[1px] w-12 overflow-hidden bg-cohere-hairline sm:w-16">
        <motion.div
          className="absolute inset-y-0 left-0 w-full origin-left bg-cohere-ink"
          initial={shouldReduceMotion ? false : { scaleX: 0 }}
          animate={{ scaleX: clamped }}
          transition={{ duration: shouldReduceMotion ? 0 : 0.5, ease: "circOut" }}
        />
      </div>
      <span className="font-mono text-[10px] tabular-nums text-cohere-slate sm:text-[11px]">
        {Math.round(clamped * 100)}%
      </span>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════
   MAIN COMPONENT
   ═══════════════════════════════════════════════════════════════════════════ */

export function PredictionDisplay({
  transcript,
  onSpeakEntry,
}: PredictionDisplayProps) {
  const locale = useLocale() as Locale;
  const localeConfig = getLocaleConfig(locale);
  const t = useTranslations("workspace.translate");
  const shouldReduceMotion = useReducedMotion();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop =
        scrollContainerRef.current.scrollHeight;
    }
  }, [transcript]);

  const handleCopy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleExport = () => {
    if (transcript.length === 0) return;
    const content = transcript
      .map(
        (e) =>
          `[${e.timestamp.toISOString()}] ${e.text} (conf: ${e.confidence.toFixed(2)})`
      )
      .join("\n");
    const blob = new Blob([content], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `signify-session-${new Date().toISOString().split("T")[0]}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleShare = async () => {
    const text = transcript.map((e) => e.text).join(" ");
    if (navigator.share) {
      try {
        await navigator.share({ title: t("shareTitle"), text });
      } catch {}
    }
  };

  return (
    <div className="flex h-full min-h-full flex-col bg-cohere-canvas text-cohere-ink selection:bg-cohere-ink selection:text-cohere-canvas">
      <div
        ref={scrollContainerRef}
        className="flex-1 space-y-6 overflow-y-auto overscroll-contain px-3 py-4 motion-safe:scroll-smooth scrollbar-none sm:space-y-8 sm:px-4 sm:py-6 md:px-6 lg:px-8"
      >
        <AnimatePresence initial={false} mode="popLayout">
          {transcript.length === 0 ? (
            <motion.div
              initial={shouldReduceMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
              className="flex min-h-[180px] flex-col items-center justify-center space-y-4 py-8 sm:min-h-[220px] sm:space-y-6 sm:py-10"
            >
              <Activity
                size={40}
                strokeWidth={0.5}
                className="text-cohere-hairline sm:size-12"
                aria-hidden="true"
              />
              <div className="space-y-1.5 text-center sm:space-y-2">
                <p className="text-sm text-cohere-muted sm:text-base">
                  {t("transcriptEmpty")}
                </p>
                <p className="text-xs text-cohere-slate sm:text-sm">
                  {t("transcriptEmptyHelp")}
                </p>
              </div>
            </motion.div>
          ) : (
            transcript.map((entry) => (
              <motion.article
                key={entry.id}
                initial={shouldReduceMotion ? false : { opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: shouldReduceMotion ? 0 : 0.2 }}
                className="group relative"
              >
                <div className="flex items-center justify-between border-b border-cohere-hairline pb-2 mb-4 sm:pb-3 sm:mb-6">
                  <div className="flex items-center gap-4 sm:gap-8">
                    <TechnicalLabel className="tabular-nums">
                      {entry.timestamp.toLocaleTimeString(localeConfig.intlLocale, {
                        hour12: false,
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })}
                    </TechnicalLabel>
                    <ConfidenceIndicator value={entry.confidence} />
                  </div>

                  <div className="flex items-center gap-2 opacity-100 transition-opacity duration-300 sm:gap-3 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                    <button
                      type="button"
                      aria-label={t("speakEntry", { text: entry.text })}
                      onClick={() => onSpeakEntry?.(entry.text)}
                      className="inline-flex size-9 items-center justify-center rounded-sm text-cohere-slate transition-colors hover:text-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:size-8"
                    >
                      <Volume2 size={15} strokeWidth={1.5} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={t("copyEntry", { text: entry.text })}
                      onClick={() => handleCopy(entry.text, entry.id)}
                      className="inline-flex size-9 items-center justify-center rounded-sm text-cohere-slate transition-colors hover:text-cohere-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cohere-focus sm:size-8"
                    >
                      {copiedId === entry.id ? (
                        <Check size={15} aria-hidden="true" />
                      ) : (
                        <Copy size={15} strokeWidth={1.5} aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <h3 className="font-display text-2xl leading-[1.2] tracking-normal text-cohere-ink sm:text-[32px]">
                  {entry.text}
                </h3>
              </motion.article>
            ))
          )}
        </AnimatePresence>
      </div>

      {/* Footer Actions */}
      <div className="shrink-0 border-t border-cohere-hairline bg-cohere-stone px-3 py-2.5 sm:px-4 sm:py-3">
        <div className="flex justify-center gap-2 sm:gap-2.5">
          <Button
            type="button"
            aria-label={t("downloadTranscript")}
            onClick={handleExport}
            disabled={transcript.length === 0}
            variant="outline"
            className="min-h-11 min-w-[118px] !px-4 !py-0 text-[13px] sm:min-h-9 sm:min-w-[132px]"
          >
            <Download className="size-3.5" aria-hidden="true" />
            <span>{t("download")}</span>
          </Button>

          <Button
            type="button"
            aria-label={t("shareTranscript")}
            onClick={handleShare}
            disabled={transcript.length === 0}
            className="min-h-11 min-w-[118px] !px-4 !py-0 text-[13px] sm:min-h-9 sm:min-w-[132px]"
          >
            <Share2 className="size-3.5" aria-hidden="true" />
            <span>{t("share")}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

export default PredictionDisplay;
