import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ReferencePageContent from "@/app/[locale]/(workspace)/reference/_content";
import * as navigation from "@/i18n/navigation";
import { createDefaultPracticeStats } from "@/lib/userData";
import { createDefaultWordPracticeStats } from "@/lib/words/wordPracticeData";
import messages from "@/messages/en.json";

const mocks = vi.hoisted(() => ({
  getPracticeStats: vi.fn(),
  getWordPracticeStats: vi.fn(),
  replace: vi.fn(),
  searchParams: new URLSearchParams(""),
}));

vi.mock("next/navigation", () => ({
  useSearchParams: () => mocks.searchParams,
}));

vi.mock("@/lib/userData", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/userData")>();
  return {
    ...actual,
    getPracticeStats: mocks.getPracticeStats,
  };
});

vi.mock("@/lib/words/wordPracticeData", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/words/wordPracticeData")>();
  return {
    ...actual,
    getWordPracticeStats: mocks.getWordPracticeStats,
  };
});

describe("ReferencePageContent integration", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://demo.supabase.co");
    mocks.searchParams = new URLSearchParams("");
    mocks.replace.mockReset();
    mocks.getPracticeStats
      .mockReset()
      .mockResolvedValue(createDefaultPracticeStats());

    const wordStats = createDefaultWordPracticeStats();
    wordStats.totalAttempts = 4;
    wordStats.correctAttempts = 3;
    wordStats.byWord["Terima Kasih"] = { attempts: 4, correct: 3 };
    mocks.getWordPracticeStats.mockReset().mockResolvedValue(wordStats);

    vi.spyOn(navigation, "useRouter").mockReturnValue({
      ...navigation.useRouter(),
      replace: mocks.replace,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("renders alphabet cards by default and navigates URL when switching to Words", async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReferencePageContent />
      </NextIntlClientProvider>,
    );

    expect(await screen.findByRole("link", { name: "Practice letter A" })).toHaveAttribute(
      "href",
      "/practice?mode=alphabet&target=A",
    );

    fireEvent.click(screen.getByRole("tab", { name: /Words/i }));
    expect(mocks.replace).toHaveBeenCalledWith("/reference?mode=words", {
      scroll: false,
    });
  });

  it("renders 40-word reference videos with crossOrigin=anonymous, search filter, stats, and Practice shortcut", async () => {
    mocks.searchParams = new URLSearchParams("mode=words");

    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <ReferencePageContent />
      </NextIntlClientProvider>,
    );

    await waitFor(() => expect(mocks.getWordPracticeStats).toHaveBeenCalled());
    expect(await screen.findByText("Showing 40 of 40 words")).toBeInTheDocument();
    expect(screen.getAllByText("75%").length).toBeGreaterThanOrEqual(1);

    const searchInput = screen.getByPlaceholderText("Search BISINDO words...");
    fireEvent.change(searchInput, { target: { value: "terima" } });
    expect(screen.getByText("Showing 1 of 40 words")).toBeInTheDocument();

    const video = screen.getByLabelText("Reference sign video for Terima Kasih");
    expect(video).toHaveAttribute("crossorigin", "anonymous");
    expect(video).toHaveAttribute(
      "src",
      "https://demo.supabase.co/storage/v1/object/public/word-reference-videos/temporal-v2/terima-kasih.mp4",
    );

    expect(
      screen.getByRole("link", { name: "Practice word Terima Kasih" }),
    ).toHaveAttribute(
      "href",
      "/practice?mode=words&target=Terima+Kasih&from=reference",
    );
  });
});
