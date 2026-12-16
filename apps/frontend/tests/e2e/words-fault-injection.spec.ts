import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test.describe("Word recognition U-04 Fault Injection & M-01..M-08", () => {
  test("U-04.1 manifest 503 fails safely without fake predictions and recovers on reload", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    let failManifest = true;
    await page.route("**/models/bisindo-words/manifest.json", async (route) => {
      if (failManifest) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ error: "service_unavailable" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/recognize?mode=words");
    await expect(
      page.getByText("Konfigurasi kata tidak dapat dimuat"),
    ).toBeVisible();
    await expect(page.getByText("Kata terdeteksi")).toHaveCount(0);

    // Restore manifest and verify recovery via reload button.
    failManifest = false;
    await page.getByRole("button", { name: "Muat ulang konfigurasi" }).click();
    await expect(
      page.getByRole("button", { name: "Aktifkan kamera otomatis" }),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("U-04.2 malformed manifest JSON fails closed without crashing the page", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.route("**/models/bisindo-words/manifest.json", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{corrupted-json",
      });
    });

    await page.goto("/recognize?mode=words");
    await expect(
      page.getByText("Konfigurasi kata tidak dapat dimuat"),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("M-01 camera permission denied shows explicit permission guidance without crashing", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          enumerateDevices: async () => [],
          getUserMedia: async () => {
            throw new DOMException("Permission denied", "NotAllowedError");
          },
        },
      });
    });

    await page.goto("/recognize?mode=words");
    await page.getByRole("button", { name: "Aktifkan kamera otomatis" }).click();

    await expect(page.getByText("Izin kamera ditolak")).toBeVisible();
    await expect(
      page.getByText("Beri izin kamera di peramban untuk memulai pengenalan kata."),
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("M-01 missing camera hardware shows device guidance cleanly", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, "mediaDevices", {
        configurable: true,
        value: {
          enumerateDevices: async () => [],
          getUserMedia: async () => {
            throw new DOMException("Requested device not found", "NotFoundError");
          },
        },
      });
    });

    await page.goto("/recognize?mode=words");
    await page.getByRole("button", { name: "Aktifkan kamera otomatis" }).click();

    await expect(page.getByText("Kamera tidak ditemukan")).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test("M-08 Diagnostics Drawer exposes E2E telemetry and exports PII-free benchmark JSON", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/recognize?mode=words");
    await page.getByRole("button", { name: /Diagnostik/i }).click();

    await expect(page.getByText("FPS ekstraksi aktual")).toBeVisible();
    await expect(page.getByText("Latensi E2E terakhir (inkl. jeda)")).toBeVisible();
    await expect(page.getByText("Cold start inisialisasi")).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter(
        (item) => item.impact === "serious" || item.impact === "critical",
      ),
    ).toEqual([]);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /Unduh Log Benchmark/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^signify-word-benchmark-.*\.json$/);

    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    const raw = readFileSync(downloadPath!, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.format).toBe("signify-word-benchmark-v1");
    expect(parsed.modelVersion).toBe("temporal-v3-bigru");
    expect(parsed.featureVersion).toBe("bisindo.xy49.v2");
    // Security check: no PII email or JWT bearer token leaked into benchmark export.
    expect(raw).not.toContain("qa@signify.local");
    expect(raw).not.toContain("eyJhbGciOi");
    expect(pageErrors).toEqual([]);
  });

  test("@a11y Guided Live AI Evaluation Lab (/words/eval) renders all 5 protocols cleanly on desktop & mobile", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/words/eval");
    await expect(
      page.getByRole("heading", { name: /Lab Pengujian AI Kamera Live/i }),
    ).toBeVisible();

    for (const label of [
      "Pemeraga & Lingkungan",
      "U-01 OOD Asing",
      "U-02 Terpotong",
      "U-03 Oklusi",
      "Stream Kontinu",
    ]) {
      await page.getByRole("button", { name: label }).click();
    }
    await expect(page.getByText(/Urutan Target \(5 Kata\)/i)).toBeVisible();

    const results = await new AxeBuilder({ page }).analyze();
    expect(
      results.violations.filter(
        (item) => item.impact === "serious" || item.impact === "critical",
      ),
    ).toEqual([]);

    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
    expect(pageErrors).toEqual([]);
  });
});
