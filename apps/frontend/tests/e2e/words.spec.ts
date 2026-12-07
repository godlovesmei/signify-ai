import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Word recognition workspace", () => {
  test("@a11y desktop /words renders cleanly without horizontal overflow or serious violations", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/words");
    await expect(page).toHaveURL(/\/recognize\?mode=words$/);
    await expect(
      page.getByRole("heading", { name: "Pengenalan Kata Otomatis" }),
    ).toBeVisible();
    await expect(page.getByLabel("Kamera pengenalan kata")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Aktifkan kamera otomatis" }),
    ).toBeVisible();

    // No per-word Start/Stop buttons exist.
    await expect(page.getByRole("button", { name: /Mulai kata/i })).toHaveCount(0);

    const results = await new AxeBuilder({ page }).analyze();
    const serious = results.violations.filter(
      (item) => item.impact === "serious" || item.impact === "critical",
    );
    expect(serious).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("mobile /words adapts tabs cleanly with zero horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/words?contributed=demo-123");
    await expect(page).toHaveURL(/\/recognize\?mode=words&contributed=demo-123$/);

    await expect(
      page.getByRole("heading", { name: "Pengenalan Kata Otomatis" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Frasa & Deteksi" }).click();
    await expect(
      page.getByRole("region", { name: "Susunan Frasa" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Riwayat" }).click();
    await expect(
      page.getByRole("region", { name: "Riwayat Sesi" }),
    ).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  });

  test("@a11y word mode switchers on /reference, /practice, /history, and /profile render cleanly", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/reference?mode=words");
    await expect(page.getByText("Menampilkan 40 dari 40 kata")).toBeVisible();
    let results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter(
        (item) => item.impact === "serious" || item.impact === "critical",
      ),
    ).toEqual([]);

    await page.goto("/practice?mode=words&target=Terima+Kasih&from=reference");
    await expect(
      page.getByRole("heading", { level: 2, name: "Terima Kasih" }),
    ).toBeVisible();
    results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter(
        (item) => item.impact === "serious" || item.impact === "critical",
      ),
    ).toEqual([]);

    await page.goto("/history?mode=words");
    await expect(
      page.getByRole("heading", { name: "Riwayat", exact: true }),
    ).toBeVisible();

    await page.goto("/profile");
    await page.getByRole("tab", { name: "Kata" }).click();
    await expect(page.getByText("Fokus latihan kata")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
