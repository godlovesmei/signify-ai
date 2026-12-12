import { expect, test } from "@playwright/test";

test.use({ storageState: { cookies: [], origins: [] } });

test("TC-005 landing and public documentation routes load", async ({ page }) => {
  for (const route of ["/", "/how-it-works", "/research", "/privacy-policy", "/terms-condition"]) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "id");
    await expect(page).toHaveURL(new RegExp(`${route === "/" ? "/$" : `${route}$`}`));
    await expect(page.locator("body")).toBeVisible();
  }

  for (const route of ["/en", "/en/research", "/en/privacy-policy", "/en/terms-condition"]) {
    const response = await page.goto(route);
    expect(response?.status()).toBe(200);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("body")).toBeVisible();
  }
});

test("public legal links open distinct pages without sign-in or JavaScript", async ({ browser }) => {
  const context = await browser.newContext({
    baseURL: process.env.PLAYWRIGHT_BASE_URL,
    javaScriptEnabled: false,
    storageState: { cookies: [], origins: [] },
  });
  const page = await context.newPage();
  for (const [home, privacy, terms] of [
    ["/", "Kebijakan Privasi", "Ketentuan Penggunaan"],
    ["/en", "Privacy Policy", "Terms of Use"],
  ]) {
    const prefix = home === "/" ? "" : home;
    await page.goto(home);
    const footer = page.getByRole("contentinfo");
    const policy = footer.getByRole("link", { name: privacy, exact: true });
    await expect(policy).toHaveAttribute("href", `${prefix}/privacy-policy`);
    await expect(footer.getByRole("link", { name: terms, exact: true })).toHaveAttribute("href", `${prefix}/terms-condition`);
    await policy.click();
    await expect(page.getByRole("heading", { level: 1, name: privacy })).toBeVisible();
    const policyBody = page.locator("main article");
    await expect(policyBody).toContainText("Supabase Auth");
    await expect(policyBody.getByRole("link", { name: "signifygesture@gmail.com" })).toHaveAttribute("href", "mailto:signifygesture@gmail.com");
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", `https://signifygesture.me${prefix}/privacy-policy`);
  }
  await context.close();
});

test("TC-005 canonicalizes default locale prefix", async ({ page, request }) => {
  const response = await request.get("/id/research", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toBe("/research");

  await page.goto("/id/terms-condition");
  await expect(page).toHaveURL(/\/terms-condition$/);
  await expect(page.locator("html")).toHaveAttribute("lang", "id");
});

test("TC-026 metadata and referenced public assets are valid", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page).toHaveTitle(/SignifyAI/);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/?$/);
  await expect(page.locator('link[rel="alternate"][hreflang="id"]')).toHaveAttribute(
    "href",
    /\/?$/,
  );
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute(
    "href",
    /\/en$/,
  );
  await expect(
    page.locator('link[rel="alternate"][hreflang="x-default"]'),
  ).toHaveAttribute("href", /\/?$/);
  await expect(page.locator('script[type="application/ld+json"]')).not.toContainText(
    "SearchAction",
  );

  await page.goto("/en/research");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/en\/research$/,
  );
  await expect(page.locator('link[rel="alternate"][hreflang="id"]')).toHaveAttribute(
    "href",
    /\/research$/,
  );

  for (const path of ["/manifest.webmanifest", "/hero.png", "/signify-icon.svg"]) {
    expect((await request.get(path)).ok()).toBe(true);
  }
});
