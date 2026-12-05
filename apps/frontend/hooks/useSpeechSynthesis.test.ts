import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSpeechSynthesis } from "./useSpeechSynthesis";

describe("useSpeechSynthesis", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("speaks utterances with configured locale, rate, and volume", () => {
    const speakMock = vi.fn();
    const cancelMock = vi.fn();
    class FakeUtterance {
      text: string;
      lang = "";
      rate = 1;
      volume = 1;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    vi.stubGlobal("speechSynthesis", { speak: speakMock, cancel: cancelMock });

    const { result } = renderHook(() =>
      useSpeechSynthesis({ lang: "id-ID", rate: 1.2, volume: 0.9 }),
    );

    act(() => {
      result.current.speak("Terima Kasih");
    });

    expect(speakMock).toHaveBeenCalledTimes(1);
    const utterance = speakMock.mock.calls[0][0] as FakeUtterance;
    expect(utterance.text).toBe("Terima Kasih");
    expect(utterance.lang).toBe("id-ID");
    expect(utterance.rate).toBe(1.2);
    expect(utterance.volume).toBe(0.9);
    expect(result.current.isSpeaking).toBe(true);

    act(() => {
      utterance.onend?.();
    });
    expect(result.current.isSpeaking).toBe(false);
  });
});
