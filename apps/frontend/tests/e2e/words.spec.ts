import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Word recognition workspace", () => {
  test("@a11y desktop /words renders cleanly without horizontal overflow or serious violations", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/words");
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
    await page.goto("/words");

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
});
