import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HistoryPageContent from "@/app/[locale]/(workspace)/history/_content";
import { getHistorySessions } from "@/lib/userData";
import { wordApi } from "@/lib/words/wordApi";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({
  searchParams: new URLSearchParams(""),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/lib/userData", () => ({
  clearHistoryEntries: vi.fn(),
  getHistorySessions: vi.fn(),
  removeHistorySession: vi.fn(),
}));

vi.mock("@/lib/words/wordApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/words/wordApi")>();
  return {
    ...actual,
    wordApi: {
      ...actual.wordApi,
      listEvents: vi.fn(),
    },
  };
});

describe("HistoryPageContent", () => {
  beforeEach(() => {
    mocks.searchParams = new URLSearchParams("");
    vi.mocked(getHistorySessions).mockReset();
    vi.mocked(wordApi.listEvents)
      .mockReset()
      .mockResolvedValue({ items: [], next_offset: null });
  });

  it("TC-014 renders an error state, retries, then renders the empty state", async () => {
    vi.mocked(getHistorySessions)
      .mockRejectedValueOnce(new Error("temporary failure"))
      .mockResolvedValueOnce({ sessions: [], hasMore: false });

    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <HistoryPageContent />
      </NextIntlClientProvider>,
    );

    expect(
      await screen.findByText("History is temporarily unavailable."),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByText("No history yet")).toBeVisible();
    expect(getHistorySessions).toHaveBeenCalledTimes(2);
  });

  it("renders word recognition history when mode=words is active", async () => {
    mocks.searchParams = new URLSearchParams("mode=words");
    vi.mocked(getHistorySessions).mockResolvedValue({
      sessions: [],
      hasMore: false,
    });
    vi.mocked(wordApi.listEvents).mockResolvedValue({
      items: [
        {
          attempt_id: "10000000-0000-4000-8000-000000000001",
          event_id: "20000000-0000-4000-8000-000000000001",
          created_at: "2026-12-07T05:00:00Z",
          replayed: false,
          persisted: true,
          model_version: "temporal-v2",
          feature_version: "bisindo.xy49.v2",
          policy_status: "development_only",
          release_stage: "experimental",
          decision: "RECOGNIZED",
          label: "Terima Kasih",
          class_index: 37,
          confidence: 0.93,
          margin: 0.8,
          reason: null,
          top_k: [{ label: "Terima Kasih", confidence: 0.93 }],
          quality: null,
          inference_ms: 2,
          processing_ms: 4,
        },
      ],
      next_offset: null,
    });

    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <HistoryPageContent />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByText("Terima Kasih")).toBeVisible();
    expect(wordApi.listEvents).toHaveBeenCalledWith(20, 0);
  });
});
