// Local Chromium real-time benchmark for temporal-v2 browser AI pipeline:
//   MediaPipe Tasks Vision Web (CPU WASM) + preprocessWordSequence + onnxruntime-web WASM.
// Zero external network access; listens strictly on 127.0.0.1.
// Usage:
//   node apps/frontend/tests/e2e/words-benchmark.local.mjs \
//     --output docs/ai-evaluation/temporal-v2/browser_benchmark_chromium.json
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
    output: resolve(REPO_ROOT, "docs/ai-evaluation/temporal-v2/browser_benchmark_chromium.json"),
    fixtures: resolve(REPO_ROOT, "data/bisindo_kata/parity_v1"),
    extractVideos: 10,
    warmRuns: 100,
    delegate: "auto",
    poseStride: null,
    maxWidth: null,
    maxHeight: null,
    enableGpuLaunch: false,
    disableGpuLaunch: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    if (key === "--output" && next) {
      args.output = resolve(next);
      i += 1;
    } else if (key === "--fixtures" && next) {
      args.fixtures = resolve(next);
      i += 1;
    } else if (key === "--extract-videos" && next) {
      args.extractVideos = Math.max(1, Number(next));
      i += 1;
    } else if (key === "--warm-runs" && next) {
      args.warmRuns = Math.max(10, Number(next));
      i += 1;
    } else if (key === "--delegate" && next) {
      args.delegate = next;
      i += 1;
    } else if (key === "--pose-stride" && next) {
      args.poseStride = Math.max(1, Number(next));
      i += 1;
    } else if (key === "--max-width" && next) {
      args.maxWidth = Math.max(16, Number(next));
      i += 1;
    } else if (key === "--max-height" && next) {
      args.maxHeight = Math.max(16, Number(next));
      i += 1;
    } else if (key === "--enable-gpu") {
      args.enableGpuLaunch = true;
    } else if (key === "--disable-gpu") {
      args.disableGpuLaunch = true;
    }
  }
  return args;
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".onnx": "application/octet-stream",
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

const BENCHMARK_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Signify AI Browser Benchmark</title></head>
<body>
<script type="module">
import * as ort from "/vendor/ort/ort.bundle.min.mjs";
import { EXTRACTOR_DEFAULTS_BY_DELEGATE, computeAspectPreservingSize } from "/lib/words/extractorConfig.js";
import { formatXy49Landmarks, formatXy49Mask } from "/lib/words/landmarkMapping.js";
import { createWordLandmarkExtractor } from "/lib/words/wordLandmarkExtractor.js";
import { preprocessWordSequence } from "/lib/words/wordPreprocess.js";

function scoreLogits(logits, labels, policy) {
  const count = labels.length;
  const temp = typeof policy.temperature === "number" && policy.temperature > 0 ? policy.temperature : 1.0;
  const scaled = new Float64Array(count);
  let maxScaled = -Infinity;
  for (let i = 0; i < count; i += 1) {
    scaled[i] = logits[i] / temp;
    if (scaled[i] > maxScaled) maxScaled = scaled[i];
  }
  const exps = new Float64Array(count);
  let sumExp = 0;
  for (let i = 0; i < count; i += 1) {
    exps[i] = Math.exp(scaled[i] - maxScaled);
    sumExp += exps[i];
  }
  const probs = new Float64Array(count);
  for (let i = 0; i < count; i += 1) probs[i] = exps[i] / sumExp;
  const energy = -temp * (maxScaled + Math.log(sumExp));
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => probs[b] - probs[a]);
  const first = order[0];
  const second = order[1];
  const confidence = probs[first];
  const margin = probs[first] - probs[second];
  const energyOk = policy.energy_threshold == null || energy <= policy.energy_threshold;
  const recognized = confidence >= policy.threshold && margin >= policy.margin && energyOk;
  return { recognized, label: recognized ? labels[first] : null, top1: labels[first], confidence, margin, energy };
}

async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const canvas = document.createElement("canvas");
const ctx = canvas.getContext("2d", { colorSpace: "srgb", willReadFrequently: true });

window.__bench = {
  async run(config) {
    let webglRenderer = null;
    try {
      const probeCanvas = document.createElement("canvas");
      const gl = probeCanvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false });
      if (gl) {
        const dbg = gl.getExtension("WEBGL_debug_renderer_info");
        webglRenderer = String((dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null) ?? gl.getParameter(gl.RENDERER) ?? "");
        gl.getExtension("WEBGL_lose_context")?.loseContext();
      }
    } catch {
      webglRenderer = null;
    }

    const coldMediaPipeStart = performance.now();
    const extractor = await createWordLandmarkExtractor({
      delegate: config.delegate,
      poseStride: config.poseStride ?? undefined,
      wasmPath: "/mediapipe/v0.10.21/wasm",
      useCacheStorage: false,
    });
    const mediapipeColdStartMs = performance.now() - coldMediaPipeStart;

    const coldOnnxStart = performance.now();
    const manifestResp = await fetch("/models/bisindo-words/manifest.json", { cache: "no-store" });
    const manifest = await manifestResp.json();
    const onnxResp = await fetch(manifest.onnx_path, { cache: "no-store" });
    const onnxBytes = await onnxResp.arrayBuffer();
    const actualSha = await sha256Hex(onnxBytes);
    if (actualSha !== manifest.onnx_sha256) {
      throw new Error("ONNX SHA-256 mismatch during benchmark");
    }
    ort.env.wasm.wasmPaths = "/ort/";
    ort.env.wasm.numThreads = window.crossOriginIsolated
      ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)))
      : 1;
    const session = await ort.InferenceSession.create(onnxBytes.slice(0), {
      executionProviders: ["wasm"],
      graphOptimizationLevel: "all",
    });
    const onnxSessionCreateMs = performance.now() - coldOnnxStart;

    // Dummy warmup matching preloadWordOnnxSession()
    const warmStart = performance.now();
    const dummySteps = 8;
    await session.run({
      values: new ort.Tensor("float32", new Float32Array(dummySteps * manifest.input_size), [1, dummySteps, manifest.input_size]),
      valid_mask: new ort.Tensor("float32", new Float32Array(dummySteps).fill(1), [1, dummySteps]),
    });
    const onnxWarmupMs = performance.now() - warmStart;
    const onnxColdStartMs = onnxSessionCreateMs + onnxWarmupMs;

    const activeDelegate = extractor.delegate;
    const activePoseStride = extractor.poseStride;
    const defaults = EXTRACTOR_DEFAULTS_BY_DELEGATE[activeDelegate];
    const maxWidth = config.maxWidth ?? defaults.maxInputWidth;
    const maxHeight = config.maxHeight ?? defaults.maxInputHeight;

    // 1. Measure real MediaPipe extraction latency + end-to-end decision accuracy on validation videos
    const extractDetectMs = [];
    let extractedFrames = 0;
    let effectiveInputSize = null;
    const videoDecisions = [];
    for (const video of config.extractVideos) {
      await extractor.reset();
      const seqLandmarks = [];
      const seqMask = [];
      const seqTimestamps = [];
      for (const frame of video.frames) {
        const resp = await fetch("/fixtures/" + frame.file);
        const blob = await resp.blob();
        const bitmap = await createImageBitmap(blob, {
          colorSpaceConversion: "none",
          premultiplyAlpha: "none",
        });
        const scaled = computeAspectPreservingSize(bitmap.width, bitmap.height, maxWidth, maxHeight);
        const targetW = scaled ? scaled.width : bitmap.width;
        const targetH = scaled ? scaled.height : bitmap.height;
        effectiveInputSize = { width: targetW, height: targetH };
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, 0, 0, targetW, targetH);
        bitmap.close();
        const detected = extractor.detectFrame(canvas, frame.timestamp_ms);
        extractDetectMs.push(detected.detectMs);
        extractedFrames += 1;
        seqLandmarks.push(formatXy49Landmarks(detected.landmarks));
        seqMask.push(formatXy49Mask(detected.mask));
        seqTimestamps.push(frame.timestamp_ms);
      }
      try {
        const pre = preprocessWordSequence(
          seqLandmarks,
          seqMask,
          seqTimestamps,
          video.width,
          video.height,
          manifest.feature_version,
        );
        const valuesTensor = new ort.Tensor("float32", pre.values, [1, pre.steps, pre.featureCount]);
        const maskTensor = new ort.Tensor("float32", new Float32Array(pre.steps).fill(1), [1, pre.steps]);
        const outputs = await session.run({ values: valuesTensor, valid_mask: maskTensor });
        const logits = outputs[session.outputNames[0] || "logits"].data;
        const dec = scoreLogits(logits, manifest.labels, manifest.policy);
        videoDecisions.push({
          truth: video.label,
          recognized: dec.recognized,
          predicted: dec.label,
          top1: dec.top1,
          correctFinal: dec.recognized && dec.label === video.label,
          correctTop1: dec.top1 === video.label,
        });
      } catch (err) {
        videoDecisions.push({
          truth: video.label,
          recognized: false,
          predicted: null,
          top1: null,
          correctFinal: false,
          correctTop1: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    extractor.close();

    // 2. Load v2 parity samples & verify Browser ONNX vs PyTorch parity + 100 warm runs
    const parityResp = await fetch("/parity-v2-fixture.json");
    const parityData = await parityResp.json();
    const samples = parityData.samples;

    let maxAbsLogitDiff = 0;
    let parityAgreed = 0;
    for (const sample of samples) {
      const pre = preprocessWordSequence(
        sample.landmarks,
        sample.mask,
        sample.timestamps_ms,
        sample.width,
        sample.height,
        manifest.feature_version,
      );
      const valuesTensor = new ort.Tensor("float32", pre.values, [1, pre.steps, pre.featureCount]);
      const validMask = new Float32Array(pre.steps).fill(1);
      const maskTensor = new ort.Tensor("float32", validMask, [1, pre.steps]);
      const outputs = await session.run({ values: valuesTensor, valid_mask: maskTensor });
      const logits = outputs[session.outputNames[0] || "logits"].data;
      for (let i = 0; i < logits.length; i += 1) {
        const diff = Math.abs(logits[i] - sample.expected_logits[i]);
        if (diff > maxAbsLogitDiff) maxAbsLogitDiff = diff;
      }
      const brDec = scoreLogits(logits, manifest.labels, manifest.policy);
      const pyDec = scoreLogits(sample.expected_logits, manifest.labels, manifest.policy);
      if (brDec.recognized === pyDec.recognized && brDec.label === pyDec.label) {
        parityAgreed += 1;
      }
    }

    // 3. Measure warm preprocess + ONNX inference over N runs
    const preprocessMsList = [];
    const onnxMsList = [];
    const pipelineMsList = [];
    const e2eIncludingEndpointMsList = [];
    const endPauseMs = manifest.segmentation?.end_pause_ms ?? 400;

    for (let i = 0; i < config.warmRuns; i += 1) {
      const sample = samples[i % samples.length];
      const t0 = performance.now();
      const pre = preprocessWordSequence(
        sample.landmarks,
        sample.mask,
        sample.timestamps_ms,
        sample.width,
        sample.height,
        manifest.feature_version,
      );
      const t1 = performance.now();
      const valuesTensor = new ort.Tensor("float32", pre.values, [1, pre.steps, pre.featureCount]);
      const validMask = new Float32Array(pre.steps).fill(1);
      const maskTensor = new ort.Tensor("float32", validMask, [1, pre.steps]);
      const outputs = await session.run({ values: valuesTensor, valid_mask: maskTensor });
      const logits = outputs[session.outputNames[0] || "logits"].data;
      scoreLogits(logits, manifest.labels, manifest.policy);
      const t2 = performance.now();

      preprocessMsList.push(t1 - t0);
      onnxMsList.push(t2 - t1);
      pipelineMsList.push(t2 - t0);
      e2eIncludingEndpointMsList.push(endPauseMs + (t2 - t0));
    }

    return {
      userAgent: navigator.userAgent,
      crossOriginIsolated: Boolean(window.crossOriginIsolated),
      hardwareConcurrency: navigator.hardwareConcurrency || null,
      ortNumThreads: ort.env.wasm.numThreads,
      requestedDelegate: config.delegate,
      resolvedDelegate: activeDelegate,
      webglRenderer,
      poseStride: activePoseStride,
      effectiveInputSize,
      modelVersion: manifest.model_version,
      featureVersion: manifest.feature_version,
      onnxBytes: onnxBytes.byteLength,
      coldStart: {
        mediapipeMs: mediapipeColdStartMs,
        onnxSessionCreateMs,
        onnxWarmupMs,
        onnxMs: onnxColdStartMs,
        totalMs: mediapipeColdStartMs + onnxColdStartMs,
      },
      extraction: {
        videos: config.extractVideos.length,
        frames: extractedFrames,
        detectMs: extractDetectMs,
        videoDecisions,
      },
      browserOnnxParity: {
        samples: samples.length,
        decisionAgreement: parityAgreed / samples.length,
        maxAbsLogitDiff,
      },
      warm: {
        runs: config.warmRuns,
        endPauseMs,
        preprocessMs: preprocessMsList,
        onnxInferenceMs: onnxMsList,
        pipelineMs: pipelineMsList,
        e2eIncludingEndpointMs: e2eIncludingEndpointMsList,
      },
    };
  },
};
</script>
</body>
</html>`;

function percentile(values, pct) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (pct / 100) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  const val = lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
  return Math.round(val * 1000) / 1000;
}

function summarizeMs(values) {
  const mean = values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
  return {
    count: values.length,
    min: percentile(values, 0),
    p50: percentile(values, 50),
    mean: Math.round(mean * 1000) / 1000,
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: percentile(values, 100),
  };
}

function startServer(fixturesDir) {
  const publicDir = resolve(FRONTEND_DIR, "public");
  const vendorVision = resolve(FRONTEND_DIR, "node_modules/@mediapipe/tasks-vision");
  const vendorOrt = resolve(FRONTEND_DIR, "node_modules/onnxruntime-web/dist");
  const libWords = resolve(FRONTEND_DIR, "lib/words");
  const parityV2Fixture = resolve(FRONTEND_DIR, "tests/fixtures/word_v3_bigru_parity.json");

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = decodeURIComponent(reqUrl.pathname);

    const commonHeaders = {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
    };

    if (pathname === "/bench.html") {
      res.writeHead(200, { ...commonHeaders, "Content-Type": MIME_TYPES[".html"] });
      res.end(BENCHMARK_HTML);
      return;
    }

    if (pathname === "/parity-v2-fixture.json") {
      res.writeHead(200, { ...commonHeaders, "Content-Type": MIME_TYPES[".json"] });
      res.end(readFileSync(parityV2Fixture));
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
      res.writeHead(200, { ...commonHeaders, "Content-Type": MIME_TYPES[".js"] });
      res.end(transpileWordModule(target));
      return;
    }

    let root = null;
    let rel = null;
    if (pathname.startsWith("/vendor/tasks-vision/")) {
      root = vendorVision;
      rel = pathname.slice("/vendor/tasks-vision/".length);
    } else if (pathname.startsWith("/vendor/ort/")) {
      root = vendorOrt;
      rel = pathname.slice("/vendor/ort/".length);
    } else if (pathname.startsWith("/fixtures/")) {
      root = fixturesDir;
      rel = pathname.slice("/fixtures/".length);
    } else if (
      pathname.startsWith("/mediapipe/") ||
      pathname.startsWith("/models/") ||
      pathname.startsWith("/ort/")
    ) {
      root = publicDir;
      rel = pathname.slice(1);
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
const parityManifest = JSON.parse(readFileSync(resolve(args.fixtures, "manifest.json"), "utf8"));
// Sample evenly across distinct classes when extractVideos > 1
const seenLabels = new Set();
const diverseVideos = [];
for (const vid of parityManifest.videos) {
  if (!seenLabels.has(vid.label)) {
    seenLabels.add(vid.label);
    diverseVideos.push(vid);
  }
  if (diverseVideos.length >= args.extractVideos) break;
}
const extractVideos = diverseVideos.length >= args.extractVideos
  ? diverseVideos
  : parityManifest.videos.slice(0, args.extractVideos);

const { server, port } = await startServer(args.fixtures);
const baseUrl = `http://127.0.0.1:${port}`;
const launchArgs = [];
if (args.enableGpuLaunch) {
  launchArgs.push("--enable-webgl", "--ignore-gpu-blocklist", "--use-gl=angle", "--use-angle=gl-egl");
} else if (args.disableGpuLaunch) {
  launchArgs.push("--disable-gpu", "--disable-webgl");
}
const browser = await chromium.launch({ headless: true, args: launchArgs });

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

  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Performance.enable");

  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  await page.goto(`${baseUrl}/bench.html`, { waitUntil: "domcontentloaded" });
  const beforeMetrics = await cdp.send("Performance.getMetrics");
  const raw = await page.evaluate(
    (payload) => window.__bench.run(payload),
    {
      delegate: args.delegate,
      poseStride: args.poseStride,
      maxWidth: args.maxWidth,
      maxHeight: args.maxHeight,
      extractVideos,
      warmRuns: args.warmRuns,
    },
  );
  const afterMetrics = await cdp.send("Performance.getMetrics");

  assert.equal(pageErrors.length, 0, `Browser errors during benchmark: ${pageErrors.join(" | ")}`);

  const pickMetric = (list, name) => list.metrics.find((m) => m.name === name)?.value ?? null;
  const detectSummary = summarizeMs(raw.extraction.detectMs);
  const achievableFpsP50 = detectSummary.p50 ? Math.round((1000 / detectSummary.p50) * 10) / 10 : null;
  const achievableFpsP95 = detectSummary.p95 ? Math.round((1000 / detectSummary.p95) * 10) / 10 : null;

  const videoDecs = raw.extraction.videoDecisions ?? [];
  const videoTop1Correct = videoDecs.filter((v) => v.correctTop1).length;
  const videoFinalCorrect = videoDecs.filter((v) => v.correctFinal).length;

  const report = {
    generatedAt: new Date().toISOString(),
    environment: "chromium_headless_local",
    userAgent: raw.userAgent,
    crossOriginIsolated: raw.crossOriginIsolated,
    hardwareConcurrency: raw.hardwareConcurrency,
    ortNumThreads: raw.ortNumThreads,
    requestedDelegate: raw.requestedDelegate,
    resolvedDelegate: raw.resolvedDelegate,
    webglRenderer: raw.webglRenderer ?? null,
    poseStride: raw.poseStride,
    effectiveInputSize: raw.effectiveInputSize,
    modelVersion: raw.modelVersion,
    featureVersion: raw.featureVersion,
    onnxBytes: raw.onnxBytes,
    coldStartMs: {
      mediapipe: Math.round(raw.coldStart.mediapipeMs * 100) / 100,
      onnxSessionCreate: Math.round(raw.coldStart.onnxSessionCreateMs * 100) / 100,
      onnxWarmup: Math.round(raw.coldStart.onnxWarmupMs * 100) / 100,
      onnx: Math.round(raw.coldStart.onnxMs * 100) / 100,
      total: Math.round(raw.coldStart.totalMs * 100) / 100,
    },
    extraction: {
      videos: raw.extraction.videos,
      frames: raw.extraction.frames,
      detectMs: detectSummary,
      achievableFpsP50,
      achievableFpsP95,
      meets15HzBudgetP95: detectSummary.p95 !== null ? detectSummary.p95 <= 66.67 : false,
      endToEndParityAccuracy: {
        videos: videoDecs.length,
        top1Correct: videoTop1Correct,
        finalSuccessCorrect: videoFinalCorrect,
        top1Rate: videoDecs.length ? Math.round((videoTop1Correct / videoDecs.length) * 10000) / 10000 : null,
        finalSuccessRate: videoDecs.length ? Math.round((videoFinalCorrect / videoDecs.length) * 10000) / 10000 : null,
      },
    },
    browserOnnxParity: {
      samples: raw.browserOnnxParity.samples,
      decisionAgreement: raw.browserOnnxParity.decisionAgreement,
      maxAbsLogitDiff: raw.browserOnnxParity.maxAbsLogitDiff,
    },
    warm: {
      runs: raw.warm.runs,
      endPauseMs: raw.warm.endPauseMs,
      preprocessMs: summarizeMs(raw.warm.preprocessMs),
      onnxInferenceMs: summarizeMs(raw.warm.onnxInferenceMs),
      pipelineMs: summarizeMs(raw.warm.pipelineMs),
      e2eIncludingEndpointMs: summarizeMs(raw.warm.e2eIncludingEndpointMs),
      meets1000msE2eTargetP95: summarizeMs(raw.warm.e2eIncludingEndpointMs).p95 <= 1000,
    },
    memoryBytes: {
      jsHeapUsedBefore: pickMetric(beforeMetrics, "JSHeapUsedSize"),
      jsHeapUsedAfter: pickMetric(afterMetrics, "JSHeapUsedSize"),
      jsHeapTotalAfter: pickMetric(afterMetrics, "JSHeapTotalSize"),
    },
  };

  mkdirSync(dirname(args.output), { recursive: true });
  writeFileSync(args.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser.close();
  server.close();
}
