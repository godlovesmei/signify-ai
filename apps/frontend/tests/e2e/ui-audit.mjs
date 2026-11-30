import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "@playwright/test";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FRONTEND_DIR = resolve(__dirname, "../..");
const PROJECT_ROOT = resolve(FRONTEND_DIR, "../..");
const OUTPUT_DIR = resolve(PROJECT_ROOT, "docs/ui-audit-screenshots");

const SUPABASE_MOCK_PORT = Number(process.env.SUPABASE_MOCK_PORT ?? 54321);
const SUPABASE_LOCAL_DATASET_PORT = 55431;
const DATASET_MOCK_PORT = Number(process.env.DATASET_MOCK_PORT ?? 54322);
const PHASE_A_PORT = Number(process.env.AUDIT_PHASE_A_PORT ?? 3100);
const PHASE_B_PORT = Number(process.env.AUDIT_PHASE_B_PORT ?? 3101);
const SKIP_BUILD = process.argv.includes("--skip-build");
const ONLY_PHASE = process.argv.includes("--phase=A")
  ? "A"
  : process.argv.includes("--phase=B")
    ? "B"
    : "ALL";

const SYNTHETIC_CONTRIBUTION_ID = "bff6b03c-a794-431e-b974-a869727b0820";
const LOCALES = ["id", "en"];
const THEMES = ["light", "dark"];
const VIEWPORTS = [
  {
    name: "desktop",
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
  },
  {
    name: "mobile",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
];

const SCENARIOS = [
  // Phase A: Public & Core Workspace on Production Build (accurate LCP)
  { slug: "01-home", path: "/", auth: false, phase: "A", label: "Landing Page" },
  {
    slug: "02-home-login-dialog",
    path: "/?login=1",
    auth: false,
    phase: "A",
    isDialog: true,
    label: "Login Dialog",
  },
  { slug: "03-how-it-works", path: "/how-it-works", auth: false, phase: "A", label: "How It Works" },
  { slug: "04-research", path: "/research", auth: false, phase: "A", label: "Research" },
  {
    slug: "05-terms-condition",
    path: "/terms-condition",
    auth: false,
    phase: "A",
    label: "Terms & Conditions",
  },
  {
    slug: "06-button-showcase",
    path: "/button",
    auth: false,
    phase: "A",
    label: "Button Design Showcase",
  },
  { slug: "07-translate", path: "/translate", auth: true, phase: "A", label: "Alphabet Translate" },
  {
    slug: "08-settings-dialog",
    path: "/translate",
    auth: true,
    phase: "A",
    isDialog: true,
    openSettings: true,
    label: "Settings Dialog",
  },
  { slug: "09-words", path: "/words", auth: true, phase: "A", label: "Word Recognition" },
  { slug: "10-practice", path: "/practice", auth: true, phase: "A", label: "BISINDO Practice" },
  { slug: "11-history", path: "/history", auth: true, phase: "A", label: "Translation History" },
  { slug: "12-reference", path: "/reference", auth: true, phase: "A", label: "Alphabet Reference" },
  { slug: "13-profile", path: "/profile", auth: true, phase: "A", label: "User Profile" },

  // Phase B: Dataset & Curator Routes on Dev Server + Dataset API Mock
  {
    slug: "14-contributions",
    path: "/contributions",
    auth: true,
    phase: "B",
    waitForTable: true,
    label: "Contributions Collection",
  },
  {
    slug: "15-contributions-new",
    path: "/contributions/new",
    auth: true,
    phase: "B",
    label: "New Contribution",
  },
  {
    slug: "16-contributions-detail",
    path: `/contributions/${SYNTHETIC_CONTRIBUTION_ID}`,
    auth: true,
    phase: "B",
    label: "Contribution Detail",
  },
  {
    slug: "17-curator",
    path: "/curator",
    auth: true,
    phase: "B",
    waitForTable: true,
    label: "Curator Panel",
  },
  {
    slug: "18-contributions-review",
    path: "/contributions/review",
    auth: true,
    phase: "B",
    waitForTable: true,
    label: "Contributions Review Alias",
  },
];

const EXPECTED_SECURITY_HEADERS = [
  "x-content-type-options",
  "x-frame-options",
  "content-security-policy",
  "referrer-policy",
  "permissions-policy",
  "cross-origin-opener-policy",
  "cross-origin-embedder-policy",
];

function assertWithinRoot(targetPath, rootDir) {
  const resolvedTarget = resolve(targetPath);
  const resolvedRoot = resolve(rootDir);
  if (!resolvedTarget.startsWith(resolvedRoot + sep)) {
    throw new Error(`Refusing to write outside boundary: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

function safeOutputPath(fileName) {
  const cleanName = basename(fileName);
  if (!/^[a-z0-9_.-]+$/i.test(cleanName)) {
    throw new Error(`Invalid output filename: ${fileName}`);
  }
  return assertWithinRoot(resolve(OUTPUT_DIR, cleanName), OUTPUT_DIR);
}

function sanitizeUrlForLog(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of ["token", "access_token", "refresh_token", "code", "key", "password", "secret"]) {
      if (parsed.searchParams.has(key)) {
        parsed.searchParams.set(key, "[REDACTED]");
      }
    }
    return parsed.toString();
  } catch {
    return String(rawUrl).slice(0, 200);
  }
}

function localizePath(path, locale) {
  if (locale === "id") return path;
  if (path === "/") return "/en";
  if (path.startsWith("/?")) return `/en${path.slice(1)}`;
  return `/en${path}`;
}

function classifyLcp(ms) {
  if (ms == null) return "N/A";
  if (ms <= 2500) return "Good";
  if (ms <= 4000) return "Needs Improvement";
  return "Poor";
}

function runCommandSyncStyle(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: FRONTEND_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
    let stderr = "";
    let stdout = "";
    child.stdout?.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", rejectPromise);
    child.on("exit", (code) => {
      if (code === 0) {
        resolvePromise({ stdout, stderr });
      } else {
        rejectPromise(
          new Error(
            `${command} ${args.join(" ")} exited with code ${code}\n${stderr.slice(-1500) || stdout.slice(-1500)}`,
          ),
        );
      }
    });
  });
}

function killProcessTree(child, signal) {
  if (child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // fall back to direct child signal
    }
  }
  try {
    child.kill(signal);
  } catch {
    // already exited
  }
}

function startDaemon(command, args, env, label, cwd = FRONTEND_DIR) {
  const child = spawn(command, args, {
    cwd,
    detached: true,
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  const appendLog = (chunk) => {
    logs = (logs + chunk.toString()).slice(-4000);
  };
  child.stdout?.on("data", appendLog);
  child.stderr?.on("data", appendLog);
  return {
    child,
    label,
    getLogs: () => logs,
    stop: async () => {
      if (child.exitCode === null) {
        killProcessTree(child, "SIGTERM");
        await new Promise((done) => {
          const timer = setTimeout(() => {
            if (child.exitCode === null) killProcessTree(child, "SIGKILL");
            done();
          }, 3000);
          child.once("exit", () => {
            clearTimeout(timer);
            done();
          });
        });
      }
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.unref();
    },
  };
}

async function waitForHttp(url, timeoutMs, daemon) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (daemon && daemon.child.exitCode !== null) {
      throw new Error(
        `${daemon.label} exited prematurely (code ${daemon.child.exitCode}):\n${daemon.getLogs()}`,
      );
    }
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (response.status >= 200 && response.status < 500) return;
    } catch {
      // retry until server listens
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(
    `Timed out waiting for ${url}${daemon ? `\nLogs (${daemon.label}):\n${daemon.getLogs()}` : ""}`,
  );
}

async function createAuthStorageState(browser, baseUrl, supabasePort, serverDaemon) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  try {
    const appOrigin = new URL(baseUrl).origin;
    const supabaseHost = new URL(`http://127.0.0.1:${supabasePort}`).hostname.split(".")[0];
    const verifierCookieName = `sb-${supabaseHost}-auth-token-code-verifier`;
    const verifierCookieValue = `base64-${Buffer.from("valid-test-verifier").toString("base64url")}`;
    const expires = Math.floor(Date.now() / 1000) + 7200;

    await context.addCookies([
      {
        name: verifierCookieName,
        value: verifierCookieValue,
        url: appOrigin,
        expires,
        httpOnly: false,
        secure: false,
        sameSite: "Lax",
      },
    ]);

    const page = await context.newPage();
    const response = await page.goto(
      `${baseUrl}/auth/callback?code=valid-test-code&next=%2Fhistory`,
      {
        waitUntil: "domcontentloaded",
        timeout: 60_000,
      },
    );
    if ((response?.status() ?? 0) >= 400) {
      const bodySnippet = (await page.locator("body").innerText().catch(() => "")).slice(0, 600);
      throw new Error(
        `Auth callback returned HTTP ${response?.status()} at ${page.url()}\nBody: ${bodySnippet}\nServer logs:\n${serverDaemon?.getLogs() ?? ""}`,
      );
    }
    await page.waitForURL(/\/history/, { timeout: 60_000 });
    await page.getByRole("heading", { name: "Riwayat", exact: true }).waitFor({ timeout: 30_000 });
    return await context.storageState();
  } finally {
    await context.close();
  }
}

async function createAuditContext(browser, { viewportConfig, locale, theme, authStorageState }) {
  const context = await browser.newContext({
    viewport: viewportConfig.viewport,
    deviceScaleFactor: viewportConfig.deviceScaleFactor,
    isMobile: viewportConfig.isMobile,
    hasTouch: viewportConfig.hasTouch,
    colorScheme: theme,
    locale: locale === "en" ? "en-US" : "id-ID",
    storageState: authStorageState ?? { cookies: [], origins: [] },
  });

  // Set theme in localStorage before themeInitScript runs, and capture LCP + CLS from start.
  await context.addInitScript((targetTheme) => {
    try {
      window.localStorage.setItem("signify:theme", targetTheme);
    } catch {
      // ignore
    }

    window.__auditMetrics = {
      lcp: null,
      cls: 0,
      lcpEntries: 0,
    };

    try {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        for (const entry of entries) {
          window.__auditMetrics.lcpEntries += 1;
          window.__auditMetrics.lcp = {
            startTime: Math.round(entry.startTime),
            renderTime: Math.round(entry.renderTime || 0),
            loadTime: Math.round(entry.loadTime || 0),
            size: entry.size || 0,
            element: entry.element?.tagName ?? null,
            id: entry.element?.id || null,
            className:
              typeof entry.element?.className === "string"
                ? entry.element.className.slice(0, 120)
                : null,
            url: entry.url || null,
          };
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {
      // PerformanceObserver unsupported
    }

    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) {
            window.__auditMetrics.cls += entry.value;
          }
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {
      // layout-shift unsupported
    }
  }, theme);

  // Keep user_preferences.theme synchronized with active audit theme without modifying supabase-mock.mjs
  await context.route("**/rest/v1/user_preferences*", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") {
      await route.continue();
      return;
    }
    const accept = req.headers()["accept"] ?? "";
    const pref = {
      theme,
      high_contrast: false,
      text_scale: 1,
      tts_speed: 1,
      tts_volume: 0.8,
    };
    const body = accept.includes("application/vnd.pgrst.object") ? pref : [pref];
    await route.fulfill({
      status: 200,
      headers: {
        "access-control-allow-origin": "*",
        "cross-origin-resource-policy": "cross-origin",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  });

  return context;
}

async function runSingleAudit({
  context,
  baseUrl,
  scenario,
  locale,
  theme,
  viewportConfig,
}) {
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  page.setDefaultNavigationTimeout(45_000);

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageErrors = [];
  const networkErrors = [];
  const externalBlocked = [];

  await page.route("**/*", async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes("/rest/v1/user_preferences")) {
      await route.fallback();
      return;
    }
    try {
      const parsed = new URL(reqUrl);
      if (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.hostname !== "127.0.0.1" &&
        parsed.hostname !== "localhost"
      ) {
        externalBlocked.push(sanitizeUrlForLog(reqUrl));
        await route.abort("blockedbyclient");
        return;
      }
    } catch {
      // non-URL schemes (data:, blob:) pass through
    }
    await route.continue();
  });

  page.on("console", (message) => {
    const type = message.type();
    const text = message.text();
    if (type === "error") {
      consoleErrors.push(text.slice(0, 500));
    } else if (type === "warning") {
      consoleWarnings.push(text.slice(0, 300));
    }
  });

  page.on("pageerror", (error) => {
    pageErrors.push(String(error?.message ?? error).slice(0, 500));
  });

  page.on("requestfailed", (request) => {
    const failureText = request.failure()?.errorText ?? "unknown";
    if (failureText === "net::ERR_BLOCKED_BY_CLIENT") return;
    networkErrors.push({
      type: "requestfailed",
      method: request.method(),
      url: sanitizeUrlForLog(request.url()),
      reason: failureText,
    });
  });

  page.on("response", (response) => {
    if (response.status() >= 400) {
      networkErrors.push({
        type: "http_error",
        status: response.status(),
        method: response.request().method(),
        url: sanitizeUrlForLog(response.url()),
      });
    }
  });

  const routePath = localizePath(scenario.path, locale);
  const fullUrl = `${baseUrl}${routePath}`;
  const screenshotName = `${locale}__${theme}__${viewportConfig.name}__${scenario.slug}.png`;
  const screenshotPath = safeOutputPath(screenshotName);

  try {
    const response = await page.goto(fullUrl, { waitUntil: "load" });
    const httpStatus = response?.status() ?? null;
    const rawHeaders = response ? await response.allHeaders() : {};
    const securityHeaders = Object.fromEntries(
      EXPECTED_SECURITY_HEADERS.map((name) => [name, rawHeaders[name] ?? null]),
    );

    // Wait for fonts and client hydration / data fetch settling
    await page.evaluate(() => document.fonts?.ready).catch(() => undefined);

    if (scenario.isDialog && !scenario.openSettings) {
      await page.getByRole("dialog").first().waitFor({ state: "visible", timeout: 15_000 });
    } else if (scenario.openSettings) {
      await page.locator("h1, main").first().waitFor({ state: "visible", timeout: 15_000 });
      const settingsLabel = locale === "en" ? "Settings" : "Pengaturan";
      if (viewportConfig.name === "mobile") {
        const moreLabel = locale === "en" ? "More" : "Lainnya";
        await page.getByRole("button", { name: moreLabel, exact: true }).click();
        await page.getByRole("button", { name: settingsLabel }).click();
      } else {
        await page.getByRole("button", { name: settingsLabel }).first().click();
      }
      await page
        .getByRole("dialog", { name: settingsLabel })
        .waitFor({ state: "visible", timeout: 15_000 });
    } else if (scenario.waitForTable) {
      await page.getByRole("table").first().waitFor({ state: "visible", timeout: 20_000 });
    } else {
      await page.locator("h1").first().waitFor({ state: "visible", timeout: 20_000 }).catch(() => undefined);
    }

    // Give dataset/loading spinners time to finish if present
    await page
      .waitForFunction(() => {
        const busy = document.querySelector('[aria-busy="true"]');
        return !busy;
      }, undefined, { timeout: 10_000 })
      .catch(() => undefined);

    // Short settle delay so buffered LCP entries and theme classes finalize
    await page.waitForTimeout(450);

    // Collect DOM, Theme, Performance (LCP/TTFB/CLS), and A11y DOM checks
    const telemetry = await page.evaluate(() => {
      const navEntry = performance.getEntriesByType("navigation")[0];
      const ttfb = navEntry ? Math.round(navEntry.responseStart - navEntry.requestStart) : null;
      const domContentLoaded = navEntry ? Math.round(navEntry.domContentLoadedEventEnd) : null;
      const loadTime = navEntry ? Math.round(navEntry.loadEventEnd) : null;

      const htmlEl = document.documentElement;
      const workspaceMain = document.getElementById("workspace-main");
      const docOverflowPx = Math.max(0, htmlEl.scrollWidth - window.innerWidth);
      const mainOverflowPx = workspaceMain
        ? Math.max(0, workspaceMain.scrollWidth - workspaceMain.clientWidth)
        : 0;

      // Broken images
      const brokenImages = Array.from(document.querySelectorAll("img"))
        .filter((img) => {
          const rect = img.getBoundingClientRect();
          const visible = rect.width > 0 || rect.height > 0;
          return visible && img.complete && img.naturalWidth === 0;
        })
        .map((img) => ({
          src: img.getAttribute("src") ?? "",
          alt: img.getAttribute("alt") ?? "",
        }));

      // Orphaned form inputs (from a11y-debugging snippet)
      const orphanedInputs = Array.from(document.querySelectorAll("input, select, textarea"))
        .filter((el) => {
          const style = getComputedStyle(el);
          if (style.display === "none" || style.visibility === "hidden" || el.type === "hidden") {
            return false;
          }
          const hasLabelFor =
            el.id && Boolean(document.querySelector(`label[for="${CSS.escape(el.id)}"]`));
          const hasAria = Boolean(
            el.getAttribute("aria-label") || el.getAttribute("aria-labelledby"),
          );
          return !hasLabelFor && !hasAria && !el.closest("label");
        })
        .map((el) => ({
          tag: el.tagName,
          id: el.id || null,
          name: el.getAttribute("name") || null,
          placeholder: el.getAttribute("placeholder") || null,
        }));

      // Heading hierarchy check
      const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, h6"))
        .filter((h) => {
          const style = getComputedStyle(h);
          return style.display !== "none" && style.visibility !== "hidden";
        })
        .map((h) => Number(h.tagName.slice(1)));
      const headingSkips = [];
      for (let i = 1; i < headings.length; i += 1) {
        if (headings[i] - headings[i - 1] > 1) {
          headingSkips.push(`h${headings[i - 1]}->h${headings[i]}`);
        }
      }

      // Small tap targets (< 44x44px) on interactive controls
      const smallTapTargets = [];
      for (const el of document.querySelectorAll("button, a[href], input, select, summary")) {
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          style.display === "none" ||
          style.visibility === "hidden" ||
          style.opacity === "0"
        ) {
          continue;
        }
        // Ignore screen-reader-only visually hidden skip links or 1px helpers
        if (rect.width <= 2 && rect.height <= 2) continue;
        if (rect.width < 44 || rect.height < 44) {
          const label = (
            el.getAttribute("aria-label") ||
            el.textContent ||
            el.getAttribute("title") ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60);
          smallTapTargets.push({
            tag: el.tagName.toLowerCase(),
            label,
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          });
        }
      }

      // LCP common DOM anti-patterns (from debug-optimize-lcp snippet)
      const lcpIssues = [];
      document.querySelectorAll('img[loading="lazy"]').forEach((img) => {
        const rect = img.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && rect.top < window.innerHeight) {
          lcpIssues.push({
            issue: "lazy-loaded image in initial viewport",
            src: img.getAttribute("src") ?? "",
          });
        }
      });
      document.querySelectorAll("img:not([fetchpriority])").forEach((img) => {
        const rect = img.getBoundingClientRect();
        if (
          rect.top < window.innerHeight &&
          rect.width * rect.height > 50000
        ) {
          lcpIssues.push({
            issue: "large viewport image without fetchpriority",
            src: img.getAttribute("src") ?? "",
          });
        }
      });
      document
        .querySelectorAll('head script:not([async]):not([defer]):not([type="module"])')
        .forEach((script) => {
          if (script.getAttribute("src")) {
            lcpIssues.push({
              issue: "render-blocking script in head",
              src: script.getAttribute("src") ?? "",
            });
          }
        });

      const viewportMeta =
        document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? null;

      return {
        finalUrl: window.location.pathname + window.location.search,
        htmlLang: htmlEl.lang || null,
        title: document.title || null,
        viewportMeta,
        isDarkClass: htmlEl.classList.contains("dark"),
        colorScheme: htmlEl.style.colorScheme || getComputedStyle(htmlEl).colorScheme,
        docOverflowPx,
        mainOverflowPx,
        mainScrollHeight: workspaceMain ? workspaceMain.scrollHeight : htmlEl.scrollHeight,
        mainClientHeight: workspaceMain ? workspaceMain.clientHeight : window.innerHeight,
        brokenImages,
        orphanedInputs,
        h1Count: headings.filter((level) => level === 1).length,
        headingSkips,
        smallTapTargetCount: smallTapTargets.length,
        smallTapTargetsSample: smallTapTargets.slice(0, 12),
        lcp: window.__auditMetrics?.lcp ?? null,
        cls: Number((window.__auditMetrics?.cls ?? 0).toFixed(4)),
        ttfb,
        domContentLoaded,
        loadTime,
        lcpIssues,
      };
    });

    // Run axe-core WCAG accessibility scan
    const axeResults = await new AxeBuilder({ page }).analyze();
    const a11yCounts = { critical: 0, serious: 0, moderate: 0, minor: 0 };
    const a11yViolations = axeResults.violations.map((v) => {
      const impact = v.impact ?? "minor";
      if (impact in a11yCounts) a11yCounts[impact] += 1;
      return {
        id: v.id,
        impact,
        help: v.help,
        tags: v.tags.filter((tag) => tag.startsWith("wcag") || tag === "best-practice"),
        nodeCount: v.nodes.length,
        sampleTargets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")),
      };
    });

    // Capture full-page screenshot (dialogs use viewport framing so fixed overlays render cleanly)
    await page.screenshot({
      path: screenshotPath,
      fullPage: !scenario.isDialog,
      animations: "disabled",
    });

    const fileStats = await stat(screenshotPath);
    const themeApplied = telemetry.isDarkClass ? "dark" : "light";
    const missingSecurityHeaders = EXPECTED_SECURITY_HEADERS.filter(
      (header) => !securityHeaders[header],
    );

    return {
      slug: scenario.slug,
      label: scenario.label,
      phase: scenario.phase,
      phaseMode: scenario.phase === "A" ? "production" : "dev-mode",
      auth: scenario.auth,
      locale,
      theme,
      themeApplied,
      themeMatch: themeApplied === theme,
      localeMatch: telemetry.htmlLang === locale,
      viewport: viewportConfig.name,
      routePath,
      finalUrl: telemetry.finalUrl,
      httpStatus,
      screenshot: screenshotName,
      screenshotBytes: fileStats.size,
      overflow: telemetry.docOverflowPx > 0 || telemetry.mainOverflowPx > 0,
      docOverflowPx: telemetry.docOverflowPx,
      mainOverflowPx: telemetry.mainOverflowPx,
      brokenImages: telemetry.brokenImages,
      a11y: {
        counts: a11yCounts,
        totalRules: a11yViolations.length,
        violations: a11yViolations,
        orphanedInputs: telemetry.orphanedInputs,
        h1Count: telemetry.h1Count,
        headingSkips: telemetry.headingSkips,
        viewportMeta: telemetry.viewportMeta,
        smallTapTargetCount:
          viewportConfig.name === "mobile" ? telemetry.smallTapTargetCount : 0,
        smallTapTargetsSample:
          viewportConfig.name === "mobile" ? telemetry.smallTapTargetsSample : [],
      },
      consoleErrors,
      consoleWarnings,
      pageErrors,
      networkErrors,
      externalBlockedCount: externalBlocked.length,
      externalBlockedSample: [...new Set(externalBlocked)].slice(0, 5),
      performance: {
        lcpMs: telemetry.lcp?.startTime ?? null,
        lcpRating: classifyLcp(telemetry.lcp?.startTime ?? null),
        lcpElement: telemetry.lcp?.element ?? null,
        lcpUrl: telemetry.lcp?.url ? sanitizeUrlForLog(telemetry.lcp.url) : null,
        cls: telemetry.cls,
        ttfbMs: telemetry.ttfb,
        domContentLoadedMs: telemetry.domContentLoaded,
        loadTimeMs: telemetry.loadTime,
        lcpIssues: telemetry.lcpIssues,
      },
      securityHeaders,
      missingSecurityHeaders,
      error: null,
    };
  } catch (err) {
    // Capture diagnostic screenshot if possible
    await page
      .screenshot({ path: screenshotPath, fullPage: false, animations: "disabled" })
      .catch(() => undefined);
    return {
      slug: scenario.slug,
      label: scenario.label,
      phase: scenario.phase,
      phaseMode: scenario.phase === "A" ? "production" : "dev-mode",
      auth: scenario.auth,
      locale,
      theme,
      themeApplied: null,
      themeMatch: false,
      localeMatch: false,
      viewport: viewportConfig.name,
      routePath,
      finalUrl: page.url(),
      httpStatus: null,
      screenshot: screenshotName,
      screenshotBytes: 0,
      overflow: false,
      docOverflowPx: 0,
      mainOverflowPx: 0,
      brokenImages: [],
      a11y: {
        counts: { critical: 0, serious: 0, moderate: 0, minor: 0 },
        totalRules: 0,
        violations: [],
        orphanedInputs: [],
        h1Count: 0,
        headingSkips: [],
        viewportMeta: null,
        smallTapTargetCount: 0,
        smallTapTargetsSample: [],
      },
      consoleErrors,
      consoleWarnings,
      pageErrors,
      networkErrors,
      externalBlockedCount: externalBlocked.length,
      externalBlockedSample: [...new Set(externalBlocked)].slice(0, 5),
      performance: {
        lcpMs: null,
        lcpRating: "N/A",
        lcpElement: null,
        lcpUrl: null,
        cls: null,
        ttfbMs: null,
        domContentLoadedMs: null,
        loadTimeMs: null,
        lcpIssues: [],
      },
      securityHeaders: {},
      missingSecurityHeaders: [],
      error: String(err?.message ?? err).slice(0, 800),
    };
  } finally {
    await page.close();
  }
}

async function verifyAdminRedirects(browser, baseUrl, authStorageState) {
  const checks = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: authStorageState,
  });
  try {
    for (const [source, expectedPattern] of [
      ["/admin/curators", /\/curator$/],
      ["/en/admin/curators", /\/en\/curator$/],
    ]) {
      const page = await context.newPage();
      await page.goto(`${baseUrl}${source}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForURL(expectedPattern, { timeout: 15_000 });
      checks.push({
        source,
        resolvedUrl: new URL(page.url()).pathname,
        passed: expectedPattern.test(new URL(page.url()).pathname),
      });
      await page.close();
    }
  } finally {
    await context.close();
  }
  return checks;
}

async function runPhase(browser, phase, baseUrl, authStorageState, results) {
  const phaseScenarios = SCENARIOS.filter((s) => s.phase === phase);
  const authGroups = [false, true];

  for (const requiresAuth of authGroups) {
    const groupScenarios = phaseScenarios.filter((s) => s.auth === requiresAuth);
    if (groupScenarios.length === 0) continue;

    for (const locale of LOCALES) {
      for (const theme of THEMES) {
        for (const viewportConfig of VIEWPORTS) {
          const context = await createAuditContext(browser, {
            viewportConfig,
            locale,
            theme,
            authStorageState: requiresAuth ? authStorageState : null,
          });

          try {
            for (const scenario of groupScenarios) {
              const entry = await runSingleAudit({
                context,
                baseUrl,
                scenario,
                locale,
                theme,
                viewportConfig,
              });
              results.push(entry);
              const lcpLabel =
                entry.performance.lcpMs != null
                  ? `${entry.performance.lcpMs}ms (${entry.performance.lcpRating})`
                  : "N/A";
              const a11yBadge = `C:${entry.a11y.counts.critical} S:${entry.a11y.counts.serious} M:${entry.a11y.counts.moderate}`;
              console.log(
                `[${results.length}/144] ${entry.screenshot} | status=${entry.httpStatus} | themeOk=${entry.themeMatch} | overflow=${entry.overflow} | a11y(${a11yBadge}) | err=${entry.consoleErrors.length + entry.pageErrors.length + entry.networkErrors.length} | LCP=${lcpLabel}${entry.error ? ` | ERROR=${entry.error}` : ""}`,
              );
            }
          } finally {
            await context.close();
          }
        }
      }
    }
  }
}

function summarizeResults(results, redirectChecks) {
  const summary = {
    generatedAt: new Date().toISOString(),
    totalRuns: results.length,
    expectedRuns: SCENARIOS.length * LOCALES.length * THEMES.length * VIEWPORTS.length,
    runErrors: results.filter((r) => r.error !== null).length,
    nonEmptyScreenshots: results.filter((r) => r.screenshotBytes > 0).length,
    themeMismatches: results.filter((r) => !r.themeMatch).length,
    localeMismatches: results.filter((r) => !r.localeMatch).length,
    overflowCount: results.filter((r) => r.overflow).length,
    brokenImageRuns: results.filter((r) => r.brokenImages.length > 0).length,
    a11yCriticalRuns: results.filter((r) => r.a11y.counts.critical > 0).length,
    a11ySeriousRuns: results.filter((r) => r.a11y.counts.serious > 0).length,
    a11yModerateRuns: results.filter((r) => r.a11y.counts.moderate > 0).length,
    a11yMinorRuns: results.filter((r) => r.a11y.counts.minor > 0).length,
    consoleErrorRuns: results.filter((r) => r.consoleErrors.length > 0).length,
    pageErrorRuns: results.filter((r) => r.pageErrors.length > 0).length,
    networkErrorRuns: results.filter((r) => r.networkErrors.length > 0).length,
    missingSecurityHeaderRuns: results.filter((r) => r.missingSecurityHeaders.length > 0).length,
    lcpProductionSummary: {
      good: results.filter((r) => r.phase === "A" && r.performance.lcpRating === "Good").length,
      needsImprovement: results.filter(
        (r) => r.phase === "A" && r.performance.lcpRating === "Needs Improvement",
      ).length,
      poor: results.filter((r) => r.phase === "A" && r.performance.lcpRating === "Poor").length,
      maxMs: Math.max(
        0,
        ...results.filter((r) => r.phase === "A").map((r) => r.performance.lcpMs ?? 0),
      ),
    },
    redirectChecks,
  };
  return summary;
}

async function createIsolatedPhaseBDir() {
  const tempRoot = await mkdtemp(resolve(tmpdir(), "signify-audit-phase-b-"));
  const entriesToCopy = [
    "app",
    "components",
    "components.json",
    "hooks",
    "i18n",
    "lib",
    "messages",
    "next-env.d.ts",
    "next.config.ts",
    "package.json",
    "postcss.config.mjs",
    "proxy.ts",
    "styles",
    "tsconfig.json",
    "utils",
  ];
  for (const name of entriesToCopy) {
    await cp(resolve(FRONTEND_DIR, name), resolve(tempRoot, name), { recursive: true });
  }
  for (const name of ["node_modules", "public"]) {
    await symlink(resolve(FRONTEND_DIR, name), resolve(tempRoot, name));
  }
  return tempRoot;
}

async function main() {
  assertWithinRoot(OUTPUT_DIR, PROJECT_ROOT);
  await mkdir(OUTPUT_DIR, { recursive: true });

  const daemons = [];
  let browser;
  let isolatedPhaseBDir = null;
  const results = [];
  let redirectChecks = [];

  try {
    // 1. Start local Supabase mocks on 127.0.0.1 (54321 for Phase A, 55431 required by local dataset mode)
    const supabaseMock = startDaemon(
      process.execPath,
      ["tests/e2e/support/supabase-mock.mjs"],
      { SUPABASE_MOCK_PORT: String(SUPABASE_MOCK_PORT) },
      "supabase-mock-phase-a",
    );
    daemons.push(supabaseMock);
    await waitForHttp(`http://127.0.0.1:${SUPABASE_MOCK_PORT}/health`, 20_000, supabaseMock);
    console.log(`Supabase mock (Phase A) ready on http://127.0.0.1:${SUPABASE_MOCK_PORT}`);

    const supabaseDatasetMock = startDaemon(
      process.execPath,
      ["tests/e2e/support/supabase-mock.mjs"],
      { SUPABASE_MOCK_PORT: String(SUPABASE_LOCAL_DATASET_PORT) },
      "supabase-mock-phase-b",
    );
    daemons.push(supabaseDatasetMock);
    await waitForHttp(
      `http://127.0.0.1:${SUPABASE_LOCAL_DATASET_PORT}/health`,
      20_000,
      supabaseDatasetMock,
    );
    console.log(
      `Supabase mock (Phase B) ready on http://127.0.0.1:${SUPABASE_LOCAL_DATASET_PORT}`,
    );

    // 2. Start local Dataset API mock on 127.0.0.1
    const datasetMock = startDaemon(
      process.execPath,
      ["tests/e2e/support/dataset-api-mock.mjs"],
      { DATASET_MOCK_PORT: String(DATASET_MOCK_PORT) },
      "dataset-api-mock",
    );
    daemons.push(datasetMock);
    await waitForHttp(`http://127.0.0.1:${DATASET_MOCK_PORT}/health`, 20_000, datasetMock);
    console.log(`Dataset API mock ready on http://127.0.0.1:${DATASET_MOCK_PORT}`);

    const phaseAEnv = {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${SUPABASE_MOCK_PORT}`,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
      NEXT_PUBLIC_DATASET_LOCAL: "false",
      NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV: "false",
    };

    // 3. Build production bundle for Phase A
    if ((ONLY_PHASE === "ALL" || ONLY_PHASE === "A") && !SKIP_BUILD) {
      console.log("Building production bundle for Phase A (accurate LCP)...");
      await runCommandSyncStyle("pnpm", ["build"], { env: phaseAEnv });
      console.log("Production build completed.");
    }

    // 4. Launch Chromium headless with synthetic media devices (no real webcam required)
    browser = await chromium.launch({
      headless: true,
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    });

    // 5. Phase A: Production server on 127.0.0.1:3100
    const nextBin = resolve(FRONTEND_DIR, "node_modules/.bin/next");
    if (ONLY_PHASE === "ALL" || ONLY_PHASE === "A") {
      const phaseAServer = startDaemon(
        nextBin,
        ["start", "--hostname", "127.0.0.1", "--port", String(PHASE_A_PORT)],
        phaseAEnv,
        "next-start-phase-a",
      );
      daemons.push(phaseAServer);
      const phaseAUrl = `http://127.0.0.1:${PHASE_A_PORT}`;
      await waitForHttp(phaseAUrl, 60_000, phaseAServer);
      console.log(`Phase A production server ready on ${phaseAUrl}`);

      const phaseAAuthState = await createAuthStorageState(
        browser,
        phaseAUrl,
        SUPABASE_MOCK_PORT,
        phaseAServer,
      );
      await runPhase(browser, "A", phaseAUrl, phaseAAuthState, results);
      await phaseAServer.stop();
      // Save Phase A checkpoint during ALL runs so metrics are preserved before Phase B
      if (ONLY_PHASE === "ALL") {
        const checkpointPath = safeOutputPath("audit-metrics.json");
        await writeFile(
          checkpointPath,
          JSON.stringify({ summary: summarizeResults(results, redirectChecks), results }, null, 2),
          "utf8",
        );
      }
    }

    // 6. Phase B: Isolated dev server on 127.0.0.1:3101 (no conflict with existing .next/dev lock)
    if (ONLY_PHASE === "ALL" || ONLY_PHASE === "B") {
      isolatedPhaseBDir = await createIsolatedPhaseBDir();
      const phaseBEnv = {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${SUPABASE_LOCAL_DATASET_PORT}`,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-publishable-key",
        NEXT_PUBLIC_DATASET_LOCAL: "true",
        NEXT_PUBLIC_DATASET_API_URL: `http://127.0.0.1:${DATASET_MOCK_PORT}`,
        NEXT_PUBLIC_DATASET_CONSENT_VERSION: "synthetic-audit-consent-v1",
        NEXT_PUBLIC_DATASET_CONSENT_TEXT:
          "Persetujuan sintetis khusus audit antarmuka lokal (tidak ada unggahan data nyata).",
      };

      const phaseBServer = startDaemon(
        nextBin,
        ["dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(PHASE_B_PORT)],
        phaseBEnv,
        "next-dev-phase-b",
        isolatedPhaseBDir,
      );
      daemons.push(phaseBServer);
      const phaseBUrl = `http://127.0.0.1:${PHASE_B_PORT}`;
      await waitForHttp(phaseBUrl, 90_000, phaseBServer);
      console.log(`Phase B dev server ready on ${phaseBUrl}`);

      const phaseBAuthState = await createAuthStorageState(
        browser,
        phaseBUrl,
        SUPABASE_LOCAL_DATASET_PORT,
        phaseBServer,
      );
      redirectChecks = await verifyAdminRedirects(browser, phaseBUrl, phaseBAuthState);
      await runPhase(browser, "B", phaseBUrl, phaseBAuthState, results);
      await phaseBServer.stop();
    }

    // 7. Save structured metrics JSON (merge with existing other-phase metrics when running single phase)
    const metricsPath = safeOutputPath("audit-metrics.json");
    let finalResults = results;
    let finalRedirectChecks = redirectChecks;
    if (ONLY_PHASE !== "ALL") {
      try {
        const existing = JSON.parse(await readFile(metricsPath, "utf8"));
        const preserved = (existing.results ?? []).filter((r) => r.phase !== ONLY_PHASE);
        finalResults =
          ONLY_PHASE === "A" ? [...results, ...preserved] : [...preserved, ...results];
        if (finalRedirectChecks.length === 0 && Array.isArray(existing.summary?.redirectChecks)) {
          finalRedirectChecks = existing.summary.redirectChecks;
        }
      } catch {
        // no prior metrics file to merge
      }
    }
    const summary = summarizeResults(finalResults, finalRedirectChecks);
    const payload = { summary, results: finalResults };
    await writeFile(metricsPath, JSON.stringify(payload, null, 2), "utf8");
    console.log("\n=== UI AUDIT SUMMARY ===");
    console.log(JSON.stringify(summary, null, 2));
    console.log(`Metrics written to: ${metricsPath}`);
  } finally {
    await browser?.close().catch(() => undefined);
    for (const daemon of daemons.reverse()) {
      await daemon.stop().catch(() => undefined);
    }
    if (isolatedPhaseBDir) {
      await rm(isolatedPhaseBDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error("UI audit failed:", err);
    process.exit(1);
  });
