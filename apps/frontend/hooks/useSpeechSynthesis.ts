"use client";

import { useCallback, useEffect, useState } from "react";

export interface UseSpeechSynthesisOptions {
  lang: string;
  rate: number;
  volume: number;
}

export function useSpeechSynthesis({
  lang,
  rate,
  volume,
}: UseSpeechSynthesisOptions) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isTtsError, setIsTtsError] = useState(false);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const speak = useCallback(
    (text: string, options: { cancelPrevious?: boolean } = {}) => {
      if (!text.trim()) return;
      if (!options.cancelPrevious && isSpeaking) return;
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        setIsTtsError(true);
        return;
      }

      if (options.cancelPrevious) {
        window.speechSynthesis.cancel();
      }
      setIsTtsError(false);
      setIsSpeaking(true);

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang;
      utterance.rate = rate;
      utterance.volume = volume;
      utterance.onend = () => setIsSpeaking(false);
      utterance.onerror = () => {
        setIsSpeaking(false);
        setIsTtsError(true);
      };
      window.speechSynthesis.speak(utterance);
    },
    [isSpeaking, lang, rate, volume],
  );

  const resetTtsState = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
    setIsTtsError(false);
  }, []);

  return { isSpeaking, isTtsError, speak, resetTtsState };
}
