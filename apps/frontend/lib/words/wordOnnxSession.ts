import type * as Ort from 'onnxruntime-web/webgpu';

import { ORT_WASM_PATH } from '@/lib/yoloModel';
import {
  DEFAULT_WORD_MAX_BODY_BYTES,
  DEFAULT_WORD_MAX_FRAMES,
  WordApiError,
  type SegmentationConfig,
  type WordConfigResponse,
  type WordDecision,
  type WordPredictRequest,
  type WordSequenceQuality,
  type WordTopKItem,
} from './wordApi';
import {
  InvalidWordSequenceError,
  preprocessWordSequence,
  WORD_FEATURE_VERSION_V1,
  WORD_FEATURE_VERSION_V2,
} from './wordPreprocess';
import { mergeSegmentationConfig } from './wordSegmenter';

export const WORD_MODEL_MANIFEST_URL = '/models/bisindo-words/manifest.json';
export const WORD_MODEL_CACHE_NAME = 'signify:words-onnx:v3';

export interface WordScoringPolicy {
  threshold: number;
  margin: number;
  temperature?: number;
  energy_threshold?: number | null;
  status: string;
  ood_validated?: boolean;
  origin?: string;
  note?: string;
}

export interface WordBrowserManifest {
  model_version: string;
  architecture: string;
  feature_version: typeof WORD_FEATURE_VERSION_V1 | typeof WORD_FEATURE_VERSION_V2;
  input_size: number;
  artifact_hash: string;
  preprocess_hash: string;
  onnx_path: string;
  onnx_sha256: string;
  onnx_bytes: number;
  release_stage: 'experimental' | 'validated';
  labels: string[];
  policy: WordScoringPolicy;
  extractor_id: string;
  extractor?: Record<string, unknown>;
  preprocess?: Record<string, unknown>;
  segmentation?: Partial<SegmentationConfig>;
  max_frames?: number;
  max_body_bytes?: number;
}

export interface ScoredWordLogits {
  recognized: boolean;
  first: number;
  confidence: number;
  margin: number;
  energy: number;
  reason: string | null;
  top_k: WordTopKItem[];
}

export interface BrowserWordInferenceResult {
  attempt_id: string;
  model_version: string;
  feature_version: string;
  policy_status: string;
  release_stage: string;
  decision: WordDecision;
  label: string | null;
  class_index: number | null;
  confidence: number | null;
  margin: number | null;
  energy: number | null;
  reason: string | null;
  top_k: WordTopKItem[];
  quality: WordSequenceQuality | null;
  preprocess_ms: number;
  inference_ms: number;
  processing_ms: number;
}

type OrtModule = typeof Ort;
type OrtSession = Ort.InferenceSession;

const SHA256_RE = /^[0-9a-f]{64}$/;

export function scoreWordLogits(
  logits: ArrayLike<number>,
  labels: ReadonlyArray<string>,
  policy: Pick<WordScoringPolicy, 'threshold' | 'margin' | 'temperature' | 'energy_threshold'>,
): ScoredWordLogits {
  const count = labels.length;
  if (logits.length !== count || count < 2) {
    throw new WordApiError(503, 'invalid_model_output', true);
  }
  const rawTemperature =
    typeof policy.temperature === 'number' && Number.isFinite(policy.temperature) && policy.temperature > 0
      ? policy.temperature
      : 1.0;

  const scaled = new Float64Array(count);
  let maxScaled = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const val = logits[i];
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      throw new WordApiError(503, 'invalid_model_output', true);
    }
    const s = val / rawTemperature;
    scaled[i] = s;
    if (s > maxScaled) maxScaled = s;
  }

  const expVals = new Float64Array(count);
  let sumExp = 0;
  for (let i = 0; i < count; i += 1) {
    const e = Math.exp(scaled[i] - maxScaled);
    expVals[i] = e;
    sumExp += e;
  }

  const scores = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    scores[i] = expVals[i] / sumExp;
  }

  const logSumExp = maxScaled + Math.log(sumExp);
  const energy = -rawTemperature * logSumExp;

  const order = Array.from({ length: count }, (_, i) => i).sort(
    (a, b) => scores[b] - scores[a],
  );
  const first = order[0];
  const second = order[1];
  const confidence = scores[first];
  const margin = scores[first] - scores[second];
  const energyThreshold = policy.energy_threshold;
  const energyOk =
    energyThreshold === undefined ||
    energyThreshold === null ||
    energy <= energyThreshold;

  const recognized =
    confidence >= policy.threshold && margin >= policy.margin && energyOk;

  let reason: string | null = null;
  if (!recognized) {
    reason =
      !energyOk && confidence >= policy.threshold
        ? 'high_ood_energy'
        : 'insufficient_score_or_margin';
  }

  return {
    recognized,
    first,
    confidence,
    margin,
    energy: Math.round(energy * 10000) / 10000,
    reason,
    top_k: order.slice(0, 3).map((idx) => ({
      label: labels[idx],
      confidence: scores[idx],
    })),
  };
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

export function validateBrowserManifest(raw: unknown): WordBrowserManifest {
  if (!raw || typeof raw !== 'object') {
    throw new WordApiError(503, 'model_manifest_invalid', false);
  }
  const m = raw as Partial<WordBrowserManifest>;
  if (
    typeof m.model_version !== 'string' ||
    !m.model_version ||
    typeof m.architecture !== 'string' ||
    (m.feature_version !== WORD_FEATURE_VERSION_V1 &&
      m.feature_version !== WORD_FEATURE_VERSION_V2) ||
    typeof m.input_size !== 'number' ||
    typeof m.onnx_path !== 'string' ||
    !m.onnx_path.startsWith('/models/bisindo-words/') ||
    m.onnx_path.includes('..') ||
    typeof m.onnx_sha256 !== 'string' ||
    !SHA256_RE.test(m.onnx_sha256) ||
    typeof m.extractor_id !== 'string' ||
    !SHA256_RE.test(m.extractor_id) ||
    !Array.isArray(m.labels) ||
    m.labels.length !== 40 ||
    !m.policy ||
    typeof m.policy.threshold !== 'number' ||
    typeof m.policy.margin !== 'number'
  ) {
    throw new WordApiError(503, 'model_manifest_invalid', false);
  }
  return m as WordBrowserManifest;
}

export function manifestToWordConfig(manifest: WordBrowserManifest): WordConfigResponse {
  return {
    ready: true,
    task: 'isolated_words_automatic_segments',
    model_version: manifest.model_version,
    architecture: manifest.architecture,
    labels: [...manifest.labels],
    preprocess: manifest.preprocess ?? {},
    feature_version: manifest.feature_version,
    extractor: manifest.extractor ?? { runtime: 'mediapipe-tasks-vision-web' },
    extractor_id: manifest.extractor_id,
    policy: { ...manifest.policy },
    release_stage: manifest.release_stage,
    stream: {
      segmentation_location: 'browser',
      unit: 'one final segment per attempt_id',
      per_word_buttons: false,
      single_hand_is_valid: true,
      segmentation: mergeSegmentationConfig(manifest.segmentation),
    },
    inference_device: 'browser-onnx',
    max_frames: manifest.max_frames ?? DEFAULT_WORD_MAX_FRAMES,
    max_body_bytes: manifest.max_body_bytes ?? DEFAULT_WORD_MAX_BODY_BYTES,
    event_store_ready: true,
  };
}

function getThreadCount(): number {
  if (!globalThis.crossOriginIsolated) return 1;
  const hardwareConcurrency = globalThis.navigator?.hardwareConcurrency ?? 2;
  return Math.max(1, Math.min(4, Math.floor(hardwareConcurrency / 2)));
}

async function fetchVerifiedOnnxBytes(
  manifest: WordBrowserManifest,
): Promise<ArrayBuffer> {
  const request = new Request(manifest.onnx_path, { cache: 'force-cache' });

  const verifyOrThrow = async (bytes: ArrayBuffer): Promise<ArrayBuffer> => {
    const actual = await sha256Hex(bytes);
    if (actual !== manifest.onnx_sha256) {
      throw new WordApiError(503, 'model_integrity_failed', false);
    }
    return bytes;
  };

  if ('caches' in globalThis) {
    const cache = await caches.open(WORD_MODEL_CACHE_NAME);
    const cached = await cache.match(request);
    if (cached) {
      const bytes = await cached.arrayBuffer();
      try {
        return await verifyOrThrow(bytes);
      } catch {
        await cache.delete(request);
      }
    }

    const response = await fetch(request);
    if (!response.ok) {
      throw new WordApiError(503, 'model_download_failed', true);
    }
    const bytes = await verifyOrThrow(await response.clone().arrayBuffer());
    await cache.put(request, response);
    return bytes;
  }

  const response = await fetch(request);
  if (!response.ok) {
    throw new WordApiError(503, 'model_download_failed', true);
  }
  return verifyOrThrow(await response.arrayBuffer());
}

export async function runWordOnnxWithSession(
  ort: OrtModule,
  session: OrtSession,
  manifest: WordBrowserManifest,
  request: WordPredictRequest,
): Promise<BrowserWordInferenceResult> {
  const started = performance.now();
  const base = {
    attempt_id: request.attempt_id,
    model_version: manifest.model_version,
    feature_version: manifest.feature_version,
    policy_status: manifest.policy.status,
    release_stage: manifest.release_stage,
  };

  if (
    request.model_version !== manifest.model_version ||
    request.feature_version !== manifest.feature_version ||
    request.extractor_id !== manifest.extractor_id
  ) {
    throw new WordApiError(409, 'model_contract_mismatch', false);
  }

  let preprocessed;
  const preprocessStart = performance.now();
  let preprocessMs = 0;
  try {
    preprocessed = preprocessWordSequence(
      request.landmarks,
      request.mask,
      request.timestamps_ms,
      request.width,
      request.height,
      manifest.feature_version,
    );
    preprocessMs = performance.now() - preprocessStart;
  } catch (error) {
    if (error instanceof InvalidWordSequenceError) {
      const elapsed = performance.now() - started;
      return {
        ...base,
        decision: 'INVALID_INPUT',
        label: null,
        class_index: null,
        confidence: null,
        margin: null,
        energy: null,
        reason: error.code,
        top_k: [],
        quality: null,
        preprocess_ms: Math.round((performance.now() - preprocessStart) * 1000) / 1000,
        inference_ms: 0,
        processing_ms: Math.round(elapsed * 1000) / 1000,
      };
    }
    throw error;
  }

  const valuesTensor = new ort.Tensor('float32', preprocessed.values, [
    1,
    preprocessed.steps,
    preprocessed.featureCount,
  ]);
  const maskData = new Float32Array(preprocessed.steps);
  maskData.fill(1);
  const maskTensor = new ort.Tensor('float32', maskData, [1, preprocessed.steps]);

  const modelStart = performance.now();
  const outputs = await session.run({
    values: valuesTensor,
    valid_mask: maskTensor,
  });
  const inferenceMs = performance.now() - modelStart;
  const outputName = session.outputNames[0] ?? 'logits';
  const logitsTensor = outputs[outputName];
  if (!logitsTensor) {
    throw new WordApiError(503, 'invalid_model_output', true);
  }

  const scored = scoreWordLogits(
    logitsTensor.data as ArrayLike<number>,
    manifest.labels,
    manifest.policy,
  );

  return {
    ...base,
    decision: scored.recognized ? 'RECOGNIZED' : 'UNRECOGNIZED',
    label: scored.recognized ? manifest.labels[scored.first] : null,
    class_index: scored.recognized ? scored.first : null,
    confidence: scored.confidence,
    margin: scored.margin,
    energy: scored.energy,
    reason: scored.reason,
    top_k: scored.top_k,
    quality: preprocessed.quality,
    preprocess_ms: Math.round(preprocessMs * 1000) / 1000,
    inference_ms: Math.round(inferenceMs * 1000) / 1000,
    processing_ms: Math.round((performance.now() - started) * 1000) / 1000,
  };
}

let cachedManifest: WordBrowserManifest | null = null;
let sessionPromise: Promise<{ ort: OrtModule; session: OrtSession; manifest: WordBrowserManifest }> | null =
  null;
let warmedSessionSha: string | null = null;
let warmupPromise: Promise<{ warmupMs: number; modelVersion: string }> | null = null;

export async function loadWordBrowserManifest(
  signal?: AbortSignal,
): Promise<WordBrowserManifest> {
  const response = await fetch(WORD_MODEL_MANIFEST_URL, {
    cache: 'no-store',
    signal,
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new WordApiError(503, 'model_manifest_unavailable', true);
  });
  if (!response.ok) {
    throw new WordApiError(503, 'model_manifest_unavailable', true);
  }
  const raw: unknown = await response.json().catch(() => null);
  const manifest = validateBrowserManifest(raw);
  cachedManifest = manifest;
  return manifest;
}

async function ensureWordOnnxSession(
  manifest: WordBrowserManifest,
): Promise<{ ort: OrtModule; session: OrtSession; manifest: WordBrowserManifest }> {
  if (sessionPromise) {
    const existing = await sessionPromise;
    if (existing.manifest.onnx_sha256 === manifest.onnx_sha256) {
      return existing;
    }
    sessionPromise = null;
    warmedSessionSha = null;
    warmupPromise = null;
  }

  sessionPromise = (async () => {
    const ort = (await import('onnxruntime-web/webgpu')) as OrtModule;
    ort.env.wasm.wasmPaths = ORT_WASM_PATH;
    ort.env.wasm.numThreads = getThreadCount();

    const modelBytes = await fetchVerifiedOnnxBytes(manifest);
    const session = await ort.InferenceSession.create(modelBytes.slice(0), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return { ort, session, manifest };
  })();

  try {
    return await sessionPromise;
  } catch (error) {
    sessionPromise = null;
    throw error;
  }
}

export async function warmupWordOnnxWithSession(
  ort: OrtModule,
  session: OrtSession,
  manifest: Pick<WordBrowserManifest, 'input_size' | 'model_version'>,
): Promise<{ warmupMs: number; modelVersion: string }> {
  const started = performance.now();
  const steps = 8;
  const featureCount = Math.max(1, Math.trunc(manifest.input_size));
  const valuesTensor = new ort.Tensor(
    'float32',
    new Float32Array(steps * featureCount),
    [1, steps, featureCount],
  );
  const maskData = new Float32Array(steps);
  maskData.fill(1);
  const maskTensor = new ort.Tensor('float32', maskData, [1, steps]);
  await session.run({
    values: valuesTensor,
    valid_mask: maskTensor,
  });
  return {
    warmupMs: Math.round((performance.now() - started) * 1000) / 1000,
    modelVersion: manifest.model_version,
  };
}

/**
 * Eagerly fetch, verify, initialize, and run a 1-shot dummy warmup on the browser ONNX session
 * while the camera/extractor initializes so the first live sign pays zero cold-start penalty.
 */
export async function preloadWordOnnxSession(
  signal?: AbortSignal,
): Promise<{ warmupMs: number; modelVersion: string }> {
  const manifest = cachedManifest ?? (await loadWordBrowserManifest(signal));
  if (warmedSessionSha === manifest.onnx_sha256 && warmupPromise) {
    return warmupPromise;
  }
  const activePromise = (async () => {
    const { ort, session } = await ensureWordOnnxSession(manifest);
    const result = await warmupWordOnnxWithSession(ort, session, manifest);
    warmedSessionSha = manifest.onnx_sha256;
    return result;
  })();
  warmupPromise = activePromise;
  try {
    return await activePromise;
  } catch (error) {
    if (warmupPromise === activePromise) {
      warmupPromise = null;
    }
    throw error;
  }
}

export async function runBrowserWordPrediction(
  payload: WordPredictRequest,
  signal?: AbortSignal,
): Promise<BrowserWordInferenceResult> {
  const manifest = cachedManifest ?? (await loadWordBrowserManifest(signal));
  const { ort, session } = await ensureWordOnnxSession(manifest);
  return runWordOnnxWithSession(ort, session, manifest, payload);
}

export function resetWordOnnxSessionCache(): void {
  cachedManifest = null;
  sessionPromise = null;
  warmedSessionSha = null;
  warmupPromise = null;
}
