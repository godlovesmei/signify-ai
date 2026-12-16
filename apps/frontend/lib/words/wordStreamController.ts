import type { ImageSource } from '@mediapipe/tasks-vision';

import type { ExtractorDelegate } from './extractorConfig';
import {
  DEFAULT_WORD_MAX_BODY_BYTES,
  DEFAULT_WORD_MAX_FRAMES,
  WordApiError,
  wordApi,
  type WordConfigResponse,
  type WordPredictRequest,
  type WordPredictionResponse,
} from './wordApi';
import type { WordLandmarkFrameResult } from './wordLandmarkExtractor';
import { WordFrameRingBuffer, type BufferedLandmarkFrame } from './wordRingBuffer';
import {
  AutomaticWordSegmenter,
  type SegmentEndReason,
  type SegmenterState,
  type WordSegment,
} from './wordSegmenter';

export const TARGET_SAMPLING_HZ = 15;
export const TARGET_FRAME_INTERVAL_MS = 1000 / TARGET_SAMPLING_HZ - 1;
const TELEMETRY_EMIT_INTERVAL_IDLE_MS = 250;
const TELEMETRY_EMIT_INTERVAL_COLLECTING_MS = 90;

export interface WordExtractorDriver {
  readonly delegate?: ExtractorDelegate;
  readonly poseStride?: number;
  readonly inputResolution?: string | null;
  readonly webglRenderer?: string | null;
  readonly fallbackReason?: string | null;
  detectFrame(source: ImageSource, timestampMs: number): WordLandmarkFrameResult | Promise<WordLandmarkFrameResult>;
}

export interface WordAttemptTiming {
  attemptId: string;
  commitReason: SegmentEndReason;
  decision: WordPredictionResponse['decision'];
  label: string | null;
  confidence: number | null;
  energy: number | null;
  frameCount: number;
  segmentDurationMs: number;
  endpointWaitMs: number;
  predictRoundtripMs: number;
  preprocessMs: number;
  inferenceMs: number;
  processingMs: number;
  e2eMs: number;
  atIso: string;
}

export interface WordBenchmarkSessionExport {
  format: 'signify-word-benchmark-v1';
  exportedAt: string;
  modelVersion: string | null;
  architecture: string | null;
  featureVersion: string | null;
  inferenceDevice: string | null;
  runtimeKind: 'worker' | 'main' | null;
  extractorDelegate: ExtractorDelegate | null;
  extractorPoseStride: number | null;
  extractorInputResolution: string | null;
  webglRenderer: string | null;
  delegateFallbackReason: string | null;
  segmentation: WordConfigResponse['stream']['segmentation'];
  userAgent: string;
  metrics: WordStreamMetrics;
  attempts: WordAttemptTiming[];
}

export interface WordStreamMetrics {
  sampledFrames: number;
  droppedWhileExtracting: number;
  droppedQueueFull: number;
  staleExtractionsIgnored: number;
  staleResponsesIgnored: number;
  extractFps?: number | null;
  extractMsP50?: number | null;
  extractMsP95?: number | null;
  bitmapIpcMsP50?: number | null;
  bitmapIpcMsP95?: number | null;
  lastCommitReason?: SegmentEndReason | null;
  lastEndpointWaitMs?: number | null;
  lastPreprocessMs?: number | null;
  lastOnnxMs?: number | null;
  lastE2eMs?: number | null;
  e2eMsP50?: number | null;
  e2eMsP95?: number | null;
  coldStartMs?: number | null;
  completedAttempts?: number;
  extractorDelegate?: ExtractorDelegate | null;
  extractorPoseStride?: number | null;
  extractorInputResolution?: string | null;
  webglRenderer?: string | null;
  delegateFallbackReason?: string | null;
  lastVelocity?: number | null;
  lastRawVelocity?: number | null;
  quietElapsedMs?: number | null;
  quietProgress?: number | null;
  isHoldingQuiet?: boolean;
}

export interface WordDroppedSegmentNotice {
  attemptId: string;
  reason: SegmentEndReason | 'queue_full' | 'invalid_frame_count';
  atMs: number;
}

export interface WordFailedAttempt {
  attemptId: string;
  payload: WordPredictRequest;
  code: string;
  status: number;
  retryable: boolean;
}

export interface WordStreamSnapshot {
  generation: number;
  segmenterState: SegmenterState;
  activeSegmentFrames: number;
  bufferedFrames: number;
  isExtracting: boolean;
  isPredicting: boolean;
  activeAttemptId: string | null;
  hasPendingSegment: boolean;
  pendingAttemptId: string | null;
  latestPrediction: WordPredictionResponse | null;
  lastDroppedSegment: WordDroppedSegmentNotice | null;
  failedAttempt: WordFailedAttempt | null;
  quietProgress?: number;
  quietElapsedMs?: number;
  isHoldingQuiet?: boolean;
  currentVelocity?: number;
  metrics: WordStreamMetrics;
}

export type WordPredictFn = (
  payload: WordPredictRequest,
  options?: { signal?: AbortSignal; maxBodyBytes?: number },
) => Promise<WordPredictionResponse>;

export interface WordStreamControllerOptions {
  config: WordConfigResponse;
  extractor: WordExtractorDriver;
  predictFn?: WordPredictFn;
  onStateChange?: (snapshot: WordStreamSnapshot) => void;
  onPrediction?: (prediction: WordPredictionResponse, timing?: WordAttemptTiming) => void;
  ringBufferCapacity?: number;
  coldStartMs?: number | null;
}

const MAX_FRAME_TIMING_SAMPLES = 120;
const MAX_ATTEMPT_TIMINGS = 200;
const MAX_FPS_GAP_MS = 2000;

function computePercentile(values: ReadonlyArray<number>, pct: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (pct / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  const value =
    lower === upper
      ? sorted[lower]
      : sorted[lower] + (sorted[upper] - sorted[lower]) * (rank - lower);
  return Math.round(value * 100) / 100;
}

function nowMonotonicMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export class WordStreamController {
  private readonly config: WordConfigResponse;
  private readonly extractor: WordExtractorDriver;
  private readonly predictFn: WordPredictFn;
  private readonly onStateChange?: (snapshot: WordStreamSnapshot) => void;
  private readonly onPrediction?: (
    prediction: WordPredictionResponse,
    timing?: WordAttemptTiming,
  ) => void;
  private readonly segmenter: AutomaticWordSegmenter;
  private readonly ringBuffer: WordFrameRingBuffer;

  private generation = 0;
  private extracting = false;
  private nextSampleMs: number | null = null;
  private lastTimestampMs: number | null = null;

  private activeRequest: {
    attemptId: string;
    generation: number;
    payload: WordPredictRequest;
    abortController: AbortController;
    meta: {
      commitReason: SegmentEndReason;
      frameCount: number;
      segmentDurationMs: number;
      endpointWaitMs: number;
      dispatchedAtMs: number;
    };
  } | null = null;

  private pendingSegment: {
    attemptId: string;
    generation: number;
    payload: WordPredictRequest;
    meta: {
      commitReason: SegmentEndReason;
      frameCount: number;
      segmentDurationMs: number;
      endpointWaitMs: number;
      emittedPerfMs: number;
    };
  } | null = null;

  private failedAttempt: WordFailedAttempt | null = null;
  private latestPrediction: WordPredictionResponse | null = null;
  private lastDroppedSegment: WordDroppedSegmentNotice | null = null;

  private readonly detectMsWindow: number[] = [];
  private readonly bitmapIpcMsWindow: number[] = [];
  private readonly frameArrivalWindow: number[] = [];
  private readonly attemptTimings: WordAttemptTiming[] = [];
  private lastEmittedPerfMs = -Infinity;
  private lastEmittedStateKey = '';

  private metrics: WordStreamMetrics = {
    sampledFrames: 0,
    droppedWhileExtracting: 0,
    droppedQueueFull: 0,
    staleExtractionsIgnored: 0,
    staleResponsesIgnored: 0,
    extractFps: null,
    extractMsP50: null,
    extractMsP95: null,
    bitmapIpcMsP50: null,
    bitmapIpcMsP95: null,
    lastCommitReason: null,
    lastEndpointWaitMs: null,
    lastPreprocessMs: null,
    lastOnnxMs: null,
    lastE2eMs: null,
    e2eMsP50: null,
    e2eMsP95: null,
    coldStartMs: null,
    completedAttempts: 0,
    extractorDelegate: null,
    extractorPoseStride: null,
    extractorInputResolution: null,
    webglRenderer: null,
    delegateFallbackReason: null,
    lastVelocity: 0,
    lastRawVelocity: 0,
    quietElapsedMs: 0,
    quietProgress: 0,
    isHoldingQuiet: false,
  };

  constructor(options: WordStreamControllerOptions) {
    this.config = options.config;
    this.extractor = options.extractor;
    this.predictFn = options.predictFn ?? wordApi.predict;
    this.onStateChange = options.onStateChange;
    this.onPrediction = options.onPrediction;
    this.segmenter = new AutomaticWordSegmenter(options.config.stream?.segmentation);
    this.ringBuffer = new WordFrameRingBuffer(
      options.ringBufferCapacity ?? options.config.max_frames ?? DEFAULT_WORD_MAX_FRAMES,
    );
    if (typeof options.coldStartMs === 'number' && Number.isFinite(options.coldStartMs)) {
      this.metrics.coldStartMs = Math.round(options.coldStartMs * 100) / 100;
    }
    this.syncExtractorTelemetry();
  }

  private syncExtractorTelemetry(framePoseStride?: number, frameResolution?: string): void {
    if (this.extractor.delegate) {
      this.metrics.extractorDelegate = this.extractor.delegate;
    }
    const stride = framePoseStride ?? this.extractor.poseStride;
    if (typeof stride === 'number' && Number.isFinite(stride)) {
      this.metrics.extractorPoseStride = stride;
    }
    const resolution = frameResolution ?? this.extractor.inputResolution;
    if (resolution !== undefined) {
      this.metrics.extractorInputResolution = resolution;
    }
    if (this.extractor.webglRenderer !== undefined) {
      this.metrics.webglRenderer = this.extractor.webglRenderer;
    }
    if (this.extractor.fallbackReason !== undefined) {
      this.metrics.delegateFallbackReason = this.extractor.fallbackReason;
    }
  }

  private syncSegmenterTelemetry(): void {
    this.metrics.lastVelocity = Math.round(this.segmenter.lastVelocity * 1000) / 1000;
    this.metrics.lastRawVelocity = Math.round(this.segmenter.lastRawVelocity * 1000) / 1000;
    this.metrics.quietElapsedMs = Math.round(this.segmenter.quietElapsedMs);
    this.metrics.quietProgress = Math.round(this.segmenter.quietProgress * 1000) / 1000;
    this.metrics.isHoldingQuiet = this.segmenter.isHoldingQuiet;
  }

  setColdStartMs(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    this.metrics.coldStartMs = Math.round(ms * 100) / 100;
    this.emit(true);
  }

  getAttemptTimings(): ReadonlyArray<WordAttemptTiming> {
    return [...this.attemptTimings];
  }

  exportBenchmarkSession(
    extra: {
      runtimeKind?: 'worker' | 'main' | null;
      extractorDelegate?: ExtractorDelegate | null;
      extractorPoseStride?: number | null;
      extractorInputResolution?: string | null;
      webglRenderer?: string | null;
      delegateFallbackReason?: string | null;
    } = {},
  ): WordBenchmarkSessionExport {
    this.syncExtractorTelemetry();
    this.syncSegmenterTelemetry();
    return {
      format: 'signify-word-benchmark-v1',
      exportedAt: new Date().toISOString(),
      modelVersion: this.config.model_version ?? null,
      architecture: this.config.architecture ?? null,
      featureVersion: this.config.feature_version ?? null,
      inferenceDevice: this.config.inference_device ?? null,
      runtimeKind: extra.runtimeKind ?? null,
      extractorDelegate: extra.extractorDelegate ?? this.metrics.extractorDelegate ?? null,
      extractorPoseStride: extra.extractorPoseStride ?? this.metrics.extractorPoseStride ?? null,
      extractorInputResolution:
        extra.extractorInputResolution ?? this.metrics.extractorInputResolution ?? null,
      webglRenderer: extra.webglRenderer ?? this.metrics.webglRenderer ?? null,
      delegateFallbackReason:
        extra.delegateFallbackReason ?? this.metrics.delegateFallbackReason ?? null,
      segmentation: this.config.stream?.segmentation,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      metrics: { ...this.metrics },
      attempts: [...this.attemptTimings],
    };
  }

  getSnapshot(): WordStreamSnapshot {
    this.syncExtractorTelemetry();
    this.syncSegmenterTelemetry();
    return {
      generation: this.generation,
      segmenterState: this.segmenter.state,
      activeSegmentFrames: this.segmenter.frames.length,
      bufferedFrames: this.ringBuffer.size,
      isExtracting: this.extracting,
      isPredicting: this.activeRequest !== null,
      activeAttemptId: this.activeRequest?.attemptId ?? null,
      hasPendingSegment: this.pendingSegment !== null,
      pendingAttemptId: this.pendingSegment?.attemptId ?? null,
      latestPrediction: this.latestPrediction,
      lastDroppedSegment: this.lastDroppedSegment,
      failedAttempt: this.failedAttempt,
      quietProgress: this.segmenter.quietProgress,
      quietElapsedMs: this.segmenter.quietElapsedMs,
      isHoldingQuiet: this.segmenter.isHoldingQuiet,
      currentVelocity: this.segmenter.lastVelocity,
      metrics: { ...this.metrics },
    };
  }

  getLatestRingBufferFrame(): BufferedLandmarkFrame | null {
    return this.ringBuffer.latest();
  }

  getRingBufferFrames() {
    return this.ringBuffer.toArray();
  }

  private computeStateKey(): string {
    return [
      this.generation,
      this.segmenter.state,
      this.segmenter.isHoldingQuiet ? 1 : 0,
      this.activeRequest?.attemptId ?? '',
      this.pendingSegment?.attemptId ?? '',
      this.latestPrediction?.event_id ?? '',
      this.lastDroppedSegment?.attemptId ?? '',
      this.failedAttempt?.attemptId ?? '',
    ].join('|');
  }

  private emit(force = false): void {
    if (!this.onStateChange) return;
    const now = nowMonotonicMs();
    const stateKey = this.computeStateKey();
    const minInterval =
      this.segmenter.state === 'COLLECTING'
        ? TELEMETRY_EMIT_INTERVAL_COLLECTING_MS
        : TELEMETRY_EMIT_INTERVAL_IDLE_MS;
    if (!force && stateKey === this.lastEmittedStateKey && now - this.lastEmittedPerfMs < minInterval) {
      return;
    }
    this.lastEmittedStateKey = stateKey;
    this.lastEmittedPerfMs = now;
    this.onStateChange(this.getSnapshot());
  }

  /**
   * Process one camera frame at ~15 Hz. Never grows an unbounded frame queue:
   * frames arriving while an extraction is already in flight are counted and dropped
   * without triggering main-thread UI re-renders.
   */
  async processFrame(
    source: ImageSource,
    rawTimestampMs: number,
    width: number,
    height: number,
  ): Promise<boolean> {
    if (!Number.isFinite(rawTimestampMs) || rawTimestampMs < 0) {
      return false;
    }

    if (this.nextSampleMs !== null && rawTimestampMs + 0.001 < this.nextSampleMs) {
      return false;
    }

    if (this.extracting) {
      this.metrics.droppedWhileExtracting += 1;
      return false;
    }

    const rounded = Math.round(rawTimestampMs);
    const stamp =
      this.lastTimestampMs !== null && rounded <= this.lastTimestampMs
        ? this.lastTimestampMs + 1
        : rounded;

    this.lastTimestampMs = stamp;
    this.nextSampleMs = rawTimestampMs + TARGET_FRAME_INTERVAL_MS;
    this.extracting = true;
    const captureGeneration = this.generation;

    try {
      const detected = await this.extractor.detectFrame(source, stamp);
      if (captureGeneration !== this.generation) {
        this.metrics.staleExtractionsIgnored += 1;
        return false;
      }

      this.metrics.sampledFrames += 1;
      this.syncExtractorTelemetry(detected.poseStride, detected.inputResolution);
      this.recordFrameTelemetry(detected.detectMs, detected.timestampMs, detected.bitmapIpcMs);
      this.ringBuffer.push({
        timestampMs: detected.timestampMs,
        landmarks: detected.landmarks,
        mask: detected.mask,
        width,
        height,
      });

      const prevState = this.segmenter.state;
      const segment = this.segmenter.push(
        detected.timestampMs,
        detected.landmarks,
        detected.mask,
        width,
        height,
      );
      if (prevState !== 'COLLECTING' && this.segmenter.state === 'COLLECTING') {
        // Clear any stale dropped-segment notice immediately once a fresh gesture begins.
        this.lastDroppedSegment = null;
      }
      this.extracting = false;
      if (segment) {
        this.handleCompletedSegment(segment, captureGeneration, detected.timestampMs);
      } else {
        this.emit(false);
      }
      return true;
    } finally {
      this.extracting = false;
    }
  }

  private recordFrameTelemetry(
    detectMs: number,
    frameTimestampMs: number,
    bitmapIpcMs?: number,
  ): void {
    if (Number.isFinite(detectMs) && detectMs >= 0) {
      this.detectMsWindow.push(detectMs);
      if (this.detectMsWindow.length > MAX_FRAME_TIMING_SAMPLES) {
        this.detectMsWindow.shift();
      }
      this.metrics.extractMsP50 = computePercentile(this.detectMsWindow, 50);
      this.metrics.extractMsP95 = computePercentile(this.detectMsWindow, 95);
    }

    if (typeof bitmapIpcMs === 'number' && Number.isFinite(bitmapIpcMs) && bitmapIpcMs >= 0) {
      this.bitmapIpcMsWindow.push(bitmapIpcMs);
      if (this.bitmapIpcMsWindow.length > MAX_FRAME_TIMING_SAMPLES) {
        this.bitmapIpcMsWindow.shift();
      }
      this.metrics.bitmapIpcMsP50 = computePercentile(this.bitmapIpcMsWindow, 50);
      this.metrics.bitmapIpcMsP95 = computePercentile(this.bitmapIpcMsWindow, 95);
    }

    if (Number.isFinite(frameTimestampMs)) {
      const prevArrival =
        this.frameArrivalWindow.length > 0
          ? this.frameArrivalWindow[this.frameArrivalWindow.length - 1]
          : null;
      if (
        prevArrival !== null &&
        (frameTimestampMs < prevArrival || frameTimestampMs - prevArrival > MAX_FPS_GAP_MS)
      ) {
        this.frameArrivalWindow.length = 0;
      }
      this.frameArrivalWindow.push(frameTimestampMs);
      if (this.frameArrivalWindow.length > MAX_FRAME_TIMING_SAMPLES) {
        this.frameArrivalWindow.shift();
      }
      if (this.frameArrivalWindow.length >= 2) {
        const spanMs =
          this.frameArrivalWindow[this.frameArrivalWindow.length - 1] -
          this.frameArrivalWindow[0];
        if (spanMs > 0) {
          const fps = ((this.frameArrivalWindow.length - 1) * 1000) / spanMs;
          this.metrics.extractFps = Math.round(fps * 10) / 10;
        }
      }
    }
  }

  private recordAttemptTiming(
    attemptId: string,
    response: WordPredictionResponse,
    meta: {
      commitReason: SegmentEndReason;
      frameCount: number;
      segmentDurationMs: number;
      endpointWaitMs: number;
      dispatchedAtMs: number;
    },
  ): WordAttemptTiming {
    const predictRoundtripMs = Math.max(0, nowMonotonicMs() - meta.dispatchedAtMs);
    const e2eMs = meta.endpointWaitMs + predictRoundtripMs;
    const inferenceMs = Math.max(0, response.inference_ms ?? 0);
    const processingMs = Math.max(0, response.processing_ms ?? 0);
    const preprocessMs =
      typeof response.preprocess_ms === 'number' && Number.isFinite(response.preprocess_ms)
        ? Math.max(0, response.preprocess_ms)
        : Math.max(0, processingMs - inferenceMs);
    const timing: WordAttemptTiming = {
      attemptId,
      commitReason: meta.commitReason,
      decision: response.decision,
      label: response.label ?? null,
      confidence: typeof response.confidence === 'number' ? response.confidence : null,
      energy: typeof response.energy === 'number' ? response.energy : null,
      frameCount: meta.frameCount,
      segmentDurationMs: Math.round(meta.segmentDurationMs * 100) / 100,
      endpointWaitMs: Math.round(meta.endpointWaitMs * 100) / 100,
      predictRoundtripMs: Math.round(predictRoundtripMs * 100) / 100,
      preprocessMs: Math.round(preprocessMs * 100) / 100,
      inferenceMs: Math.round(inferenceMs * 100) / 100,
      processingMs: Math.round(processingMs * 100) / 100,
      e2eMs: Math.round(e2eMs * 100) / 100,
      atIso: new Date().toISOString(),
    };
    this.attemptTimings.push(timing);
    if (this.attemptTimings.length > MAX_ATTEMPT_TIMINGS) {
      this.attemptTimings.shift();
    }
    const e2eList = this.attemptTimings.map((item) => item.e2eMs);
    this.metrics.lastCommitReason = timing.commitReason;
    this.metrics.lastEndpointWaitMs = timing.endpointWaitMs;
    this.metrics.lastPreprocessMs = timing.preprocessMs;
    this.metrics.lastOnnxMs = timing.inferenceMs;
    this.metrics.lastE2eMs = timing.e2eMs;
    this.metrics.e2eMsP50 = computePercentile(e2eList, 50);
    this.metrics.e2eMsP95 = computePercentile(e2eList, 95);
    this.metrics.completedAttempts = this.attemptTimings.length;
    return timing;
  }

  private handleCompletedSegment(
    segment: WordSegment,
    captureGeneration: number,
    atMs: number,
  ): void {
    if (!segment.valid) {
      this.lastDroppedSegment = {
        attemptId: segment.attemptId,
        reason: segment.reason,
        atMs,
      };
      this.emit(true);
      return;
    }

    if (!this.config.ready || !this.config.model_version || !this.config.extractor_id) {
      this.failedAttempt = null;
      this.lastDroppedSegment = {
        attemptId: segment.attemptId,
        reason: 'invalid_frame_count',
        atMs,
      };
      this.emit(true);
      return;
    }

    const maxFrames = this.config.max_frames ?? DEFAULT_WORD_MAX_FRAMES;
    if (segment.frames.length < 2 || segment.frames.length > maxFrames) {
      this.lastDroppedSegment = {
        attemptId: segment.attemptId,
        reason: 'invalid_frame_count',
        atMs,
      };
      this.emit(true);
      return;
    }

    const payload = segment.buildPredictRequest({
      modelVersion: this.config.model_version,
      extractorId: this.config.extractor_id,
      featureVersion: this.config.feature_version,
      maxFrames,
    });
    const lastFrameTs = segment.frames[segment.frames.length - 1]?.timestampMs ?? segment.startedAtMs;
    const segmentDurationMs = Math.max(0, lastFrameTs - segment.startedAtMs);
    const endpointWaitMs = Math.max(0, segment.emittedAtMs - segment.motionEndTimestampMs);
    const emittedPerfMs = nowMonotonicMs();

    if (this.activeRequest === null && this.failedAttempt === null) {
      this.lastDroppedSegment = null;
      this.dispatchPrediction(segment.attemptId, payload, captureGeneration, {
        commitReason: segment.reason,
        frameCount: segment.frames.length,
        segmentDurationMs,
        endpointWaitMs,
        dispatchedAtMs: emittedPerfMs,
      });
      return;
    }

    if (this.pendingSegment === null) {
      this.lastDroppedSegment = null;
      this.pendingSegment = {
        attemptId: segment.attemptId,
        generation: captureGeneration,
        payload,
        meta: {
          commitReason: segment.reason,
          frameCount: segment.frames.length,
          segmentDurationMs,
          endpointWaitMs,
          emittedPerfMs,
        },
      };
      this.emit(true);
      return;
    }

    this.metrics.droppedQueueFull += 1;
    this.lastDroppedSegment = {
      attemptId: segment.attemptId,
      reason: 'queue_full',
      atMs,
    };
    this.emit(true);
  }

  private dispatchPrediction(
    attemptId: string,
    payload: WordPredictRequest,
    requestGeneration: number,
    meta: {
      commitReason: SegmentEndReason;
      frameCount: number;
      segmentDurationMs: number;
      endpointWaitMs: number;
      dispatchedAtMs: number;
    },
  ): void {
    const abortController = new AbortController();
    this.activeRequest = {
      attemptId,
      generation: requestGeneration,
      payload,
      abortController,
      meta,
    };
    this.failedAttempt = null;
    this.emit(true);

    const maxBodyBytes = this.config.max_body_bytes ?? DEFAULT_WORD_MAX_BODY_BYTES;
    void this.predictFn(payload, {
      signal: abortController.signal,
      maxBodyBytes,
    })
      .then((response) => {
        if (requestGeneration !== this.generation || this.activeRequest?.attemptId !== attemptId) {
          this.metrics.staleResponsesIgnored += 1;
          this.emit(false);
          return;
        }
        const activeMeta = this.activeRequest.meta;
        this.activeRequest = null;
        this.failedAttempt = null;
        this.latestPrediction = response;
        const timing = this.recordAttemptTiming(attemptId, response, activeMeta);
        this.onPrediction?.(response, timing);
        this.drainPending(requestGeneration);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          if (this.activeRequest?.attemptId === attemptId && requestGeneration === this.generation) {
            this.activeRequest = null;
            this.emit(true);
          }
          return;
        }
        if (requestGeneration !== this.generation || this.activeRequest?.attemptId !== attemptId) {
          this.metrics.staleResponsesIgnored += 1;
          this.emit(false);
          return;
        }
        this.activeRequest = null;
        const apiError =
          error instanceof WordApiError
            ? error
            : new WordApiError(0, 'network_error', true);
        this.failedAttempt = {
          attemptId,
          payload,
          code: apiError.code,
          status: apiError.status,
          retryable: apiError.retryable,
        };
        this.emit(true);
      });
  }

  private drainPending(currentGeneration: number): void {
    const next = this.pendingSegment;
    this.pendingSegment = null;
    if (next && next.generation === currentGeneration) {
      const queueWaitMs = Math.max(0, nowMonotonicMs() - next.meta.emittedPerfMs);
      this.dispatchPrediction(next.attemptId, next.payload, next.generation, {
        commitReason: next.meta.commitReason,
        frameCount: next.meta.frameCount,
        segmentDurationMs: next.meta.segmentDurationMs,
        endpointWaitMs: next.meta.endpointWaitMs + queueWaitMs,
        dispatchedAtMs: nowMonotonicMs(),
      });
      return;
    }
    this.emit(true);
  }

  /**
   * Retry the last failed prediction using the exact same payload and attempt_id
   * so backend idempotency prevents duplicate recognition events.
   */
  retryLastFailed(): boolean {
    if (!this.failedAttempt || !this.failedAttempt.retryable || this.activeRequest !== null) {
      return false;
    }
    const { attemptId, payload } = this.failedAttempt;
    const durationMs =
      payload.timestamps_ms.length >= 2
        ? payload.timestamps_ms[payload.timestamps_ms.length - 1] - payload.timestamps_ms[0]
        : 0;
    this.dispatchPrediction(attemptId, payload, this.generation, {
      commitReason: 'end_pause',
      frameCount: payload.timestamps_ms.length,
      segmentDurationMs: durationMs,
      endpointWaitMs: 0,
      dispatchedAtMs: nowMonotonicMs(),
    });
    return true;
  }

  dismissFailedAttempt(): void {
    if (!this.failedAttempt) {
      return;
    }
    this.failedAttempt = null;
    this.drainPending(this.generation);
  }

  /**
   * Invalidate the current camera session (stop, unmount, or handoff to contributor recorder).
   * Bumps generation so delayed async extractions or HTTP responses cannot mutate state.
   */
  resetSession(): void {
    this.generation += 1;
    if (this.activeRequest) {
      this.activeRequest.abortController.abort();
      this.activeRequest = null;
    }
    this.pendingSegment = null;
    this.failedAttempt = null;
    this.lastDroppedSegment = null;
    this.nextSampleMs = null;
    this.lastTimestampMs = null;
    this.frameArrivalWindow.length = 0;
    this.segmenter.reset();
    this.ringBuffer.clear();
    this.emit(true);
  }
}
