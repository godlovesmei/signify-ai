// Offline Browser/Python parity runner on validation PNG frames.
// Zero external network access. Run from repo root or apps/frontend:
//   node apps/frontend/tests/e2e/words-parity.local.mjs --fixtures data/bisindo_kata/parity_v1 --output data/bisindo_kata/parity_v1/browser_cpu.jsonl
import assert from "node:assert/strict";
import { createWriteStream, existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import ts from "typescript";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = resolve(SCRIPT_DIR, "../..");
const REPO_ROOT = resolve(FRONTEND_DIR, "../..");

function parseArgs(argv) {
  const args = {
    fixtures: resolve(REPO_ROOT, "data/bisindo_kata/parity_v1"),
    output: "",
    delegate: "CPU",
    limit: 0,
    recycleEvery: 40,
    gpuArgs: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === "--fixtures" && next) {
      args.fixtures = resolve(next);
      i += 1;
    } else if (key === "--output" && next) {
      args.output = resolve(next);
      i += 1;
    } else if (key === "--delegate" && next) {
      assert.ok(next === "CPU" || next === "GPU", "delegate must be CPU or GPU");
      args.delegate = next;
      i += 1;
    } else if (key === "--recycle-every" && next) {
      args.recycleEvery = Number(next);
      assert.ok(Number.isInteger(args.recycleEvery) && args.recycleEvery >= 0);
      i += 1;
    } else if (key === "--limit" && next) {
      args.limit = Number(next);
      assert.ok(Number.isInteger(args.limit) && args.limit >= 0);
      i += 1;
    } else if (key === "--gpu-args") {
      args.gpuArgs = true;
    } else {
      throw new Error(`Unknown argument: ${key}`);
    }
  }
  if (!args.output) {
    args.output = resolve(args.fixtures, `browser_${args.delegate.toLowerCase()}.jsonl`);
  }
  return args;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".task": "application/octet-stream",
  ".wasm": "application/wasm",
};

function safeResolveWithin(rootDir, relativePath) {
  const clean = relativePath.replace(/^\/+/, "");
  const resolved = resolve(rootDir, clean);
  const boundary = rootDir.endsWith(sep) ? rootDir : rootDir + sep;
  if (resolved !== rootDir && !resolved.startsWith(boundary)) {
    return null;
  }
  return resolved;
}

function transpileWordModule(tsPath) {
  const source = readFileSync(tsPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2020,
      target: ts.ScriptTarget.ES2020,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
    },
  });
  return outputText
    .replace(/from\s+(['"])@mediapipe\/tasks-vision\1/g, 'from "/vendor/tasks-vision/vision_bundle.mjs"')
    .replace(/from\s+(['"])\.\/([^'"\n]+)\1/g, 'from "./$2.js"');
}

const PARITY_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Word Landmark Parity</title></head>
<body>
<script type="module">
import { createWordLandmarkExtractor } from "/lib/words/wordLandmarkExtractor.js";
import { formatXy49Landmarks, formatXy49Mask } from "/lib/words/landmarkMapping.js";

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });
let extractor = null;

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

window.__parity = {
  async init(delegate) {
    extractor = await createWordLandmarkExtractor({
      delegate,
      wasmPath: "/mediapipe/v0.10.21/wasm",
      useCacheStorage: false,
    });
    return {
      metadata: extractor.metadata,
      crossOriginIsolated: Boolean(window.crossOriginIsolated),
      userAgent: navigator.userAgent,
      webGL2: Boolean(document.createElement("canvas").getContext("webgl2")),
    };
  },
  async runVideo(video) {
    await extractor.reset();
    const rgbHashes = [];
    const timestampsMs = [];
    const landmarks = [];
    const mask = [];
    const detectMs = [];

    for (const frame of video.frames) {
      const response = await fetch("/fixtures/" + frame.file);
      if (!response.ok) {
        throw new Error("Failed to fetch fixture frame " + frame.file + ": " + response.status);
      }
      const blob = await response.blob();
      const bitmap = await createImageBitmap(blob, {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();

      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const rgba = imageData.data;
      const rgb = new Uint8Array(canvas.width * canvas.height * 3);
      for (let src = 0, dst = 0; src < rgba.length; src += 4, dst += 3) {
        rgb[dst] = rgba[src];
        rgb[dst + 1] = rgba[src + 1];
        rgb[dst + 2] = rgba[src + 2];
      }
      const actualHash = await sha256Hex(rgb.buffer);
      if (actualHash !== frame.rgb_sha256) {
        throw new Error("Decoded RGB hash mismatch for " + frame.file);
      }

      const detected = extractor.detectFrame(imageData, frame.timestamp_ms);
      rgbHashes.push(actualHash);
      timestampsMs.push(detected.timestampMs);
      landmarks.push(formatXy49Landmarks(detected.landmarks));
      mask.push(formatXy49Mask(detected.mask));
      detectMs.push(Math.round(detected.detectMs * 1000) / 1000);
    }

    return {
      type: "video",
      id: video.id,
      rgb_sha256: rgbHashes,
      timestamps_ms: timestampsMs,
      landmarks,
      mask,
      detect_ms: detectMs,
    };
  },
  close() {
    extractor?.close();
    extractor = null;
  },
};
</script>
</body>
</html>
`;

function startServer(fixturesDir) {
  const publicMediapipe = resolve(FRONTEND_DIR, "public/mediapipe");
  const vendorVision = resolve(FRONTEND_DIR, "node_modules/@mediapipe/tasks-vision");
  const libWords = resolve(FRONTEND_DIR, "lib/words");

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(reqUrl.pathname);

    const commonHeaders = {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    };

    if (pathname === "/parity.html") {
      res.writeHead(200, { ...commonHeaders, "Content-Type": MIME_TYPES[".html"] });
      res.end(PARITY_HTML);
      return;
    }

    if (pathname.startsWith("/lib/words/") && pathname.endsWith(".js")) {
      const tsRel = pathname.slice("/lib/words/".length).replace(/\.js$/, ".ts");
      const target = safeResolveWithin(libWords, tsRel);
      if (!target || !existsSync(target)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const js = transpileWordModule(target);
      res.writeHead(200, { ...commonHeaders, "Content-Type": MIME_TYPES[".js"] });
      res.end(js);
      return;
    }

    let root = null;
    let rel = null;
    if (pathname.startsWith("/mediapipe/")) {
      root = publicMediapipe;
      rel = pathname.slice("/mediapipe/".length);
    } else if (pathname.startsWith("/vendor/tasks-vision/")) {
      root = vendorVision;
      rel = pathname.slice("/vendor/tasks-vision/".length);
    } else if (pathname.startsWith("/fixtures/")) {
      root = fixturesDir;
      rel = pathname.slice("/fixtures/".length);
    }

    if (!root || rel === null) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const filePath = safeResolveWithin(root, rel);
    if (!filePath || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const contentType = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
    res.writeHead(200, { ...commonHeaders, "Content-Type": contentType });
    res.end(readFileSync(filePath));
  });

  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolvePromise({ server, port: address.port });
    });
  });
}

const args = parseArgs(process.argv.slice(2));
const manifest = JSON.parse(readFileSync(resolve(args.fixtures, "manifest.json"), "utf8"));
const videos = args.limit > 0 ? manifest.videos.slice(0, args.limit) : manifest.videos;

const { server, port } = await startServer(args.fixtures);
const baseUrl = `http://127.0.0.1:${port}`;
const launchOptions = {
  headless: true,
  args: args.gpuArgs
    ? ["--use-gl=angle", "--use-angle=swiftshader-webgl", "--enable-webgl"]
    : [],
};
const browser = await chromium.launch(launchOptions);
const outStream = createWriteStream(args.output, { encoding: "utf8" });

const ALLOWED_MEDIAPIPE_CONSOLE_ERRORS = [
  /^INFO: Created TensorFlow Lite XNNPACK delegate for CPU\.$/,
  /^INFO: Created TensorFlow Lite delegate for GPU\.$/,
  /^W\d{4}\s/,
  /^I\d{4}\s/,
];

function isAllowedRuntimeConsoleError(text) {
  return ALLOWED_MEDIAPIPE_CONSOLE_ERRORS.some((pattern) => pattern.test(text.trim()));
}

try {
  const context = await browser.newContext();
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      ["http:", "https:"].includes(url.protocol) &&
      !["127.0.0.1", "localhost"].includes(url.hostname)
    ) {
      return route.abort();
    }
    return route.continue();
  });

  const pageErrors = [];
  const openFreshPage = async () => {
    const page = await context.newPage();
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error" && !isAllowedRuntimeConsoleError(msg.text())) {
        pageErrors.push(msg.text());
      }
    });
    await page.goto(`${baseUrl}/parity.html`, { waitUntil: "domcontentloaded" });
    const initInfo = await page.evaluate((delegate) => window.__parity.init(delegate), args.delegate);
    return { page, initInfo };
  };

  let { page, initInfo } = await openFreshPage();

  outStream.write(
    `${JSON.stringify({
      type: "runtime",
      runtime: {
        browser: "chromium",
        user_agent: initInfo.userAgent,
        cross_origin_isolated: initInfo.crossOriginIsolated,
        webgl2: initInfo.webGL2,
        reset_mode: "recreate",
        recycle_every: args.recycleEvery,
      },
      extractor: initInfo.metadata,
    })}\n`,
  );

  for (let i = 0; i < videos.length; i += 1) {
    if (i > 0 && args.recycleEvery > 0 && i % args.recycleEvery === 0) {
      await page.evaluate(() => window.__parity.close());
      await page.close();
      ({ page, initInfo } = await openFreshPage());
    }
    const video = videos[i];
    const record = await page.evaluate(
      (targetVideo) => window.__parity.runVideo(targetVideo),
      video,
    );
    outStream.write(`${JSON.stringify(record)}\n`);
    if ((i + 1) % 20 === 0 || i + 1 === videos.length) {
      console.log(JSON.stringify({ processed: i + 1, total: videos.length, delegate: args.delegate }));
    }
  }

  await page.evaluate(() => window.__parity.close());
  await page.close();
  assert.equal(pageErrors.length, 0, `Browser errors observed: ${pageErrors.join(" | ")}`);
} finally {
  await new Promise((resolveClose) => outStream.end(resolveClose));
  await browser.close();
  server.close();
}
