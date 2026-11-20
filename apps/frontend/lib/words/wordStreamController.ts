import type { ImageSource } from '@mediapipe/tasks-vision';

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
import { WordFrameRingBuffer } from './wordRingBuffer';
import {
  AutomaticWordSegmenter,
  type SegmentEndReason,
  type SegmenterState,
  type WordSegment,
} from './wordSegmenter';

export const TARGET_SAMPLING_HZ = 15;
export const TARGET_FRAME_INTERVAL_MS = 1000 / TARGET_SAMPLING_HZ - 1;

export interface WordExtractorDriver {
  detectFrame(source: ImageSource, timestampMs: number): WordLandmarkFrameResult | Promise<WordLandmarkFrameResult>;
}

export interface WordStreamMetrics {
  sampledFrames: number;
  droppedWhileExtracting: number;
  droppedQueueFull: number;
  staleExtractionsIgnored: number;
  staleResponsesIgnored: number;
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
  onPrediction?: (prediction: WordPredictionResponse) => void;
  ringBufferCapacity?: number;
}

export class WordStreamController {
  private readonly config: WordConfigResponse;
  private readonly extractor: WordExtractorDriver;
  private readonly predictFn: WordPredictFn;
  private readonly onStateChange?: (snapshot: WordStreamSnapshot) => void;
  private readonly onPrediction?: (prediction: WordPredictionResponse) => void;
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
  } | null = null;

  private pendingSegment: {
    attemptId: string;
    generation: number;
    payload: WordPredictRequest;
  } | null = null;

  private failedAttempt: WordFailedAttempt | null = null;
  private latestPrediction: WordPredictionResponse | null = null;
  private lastDroppedSegment: WordDroppedSegmentNotice | null = null;

  private metrics: WordStreamMetrics = {
    sampledFrames: 0,
    droppedWhileExtracting: 0,
    droppedQueueFull: 0,
    staleExtractionsIgnored: 0,
    staleResponsesIgnored: 0,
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
  }

  getSnapshot(): WordStreamSnapshot {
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
      metrics: { ...this.metrics },
    };
  }

  getRingBufferFrames() {
    return this.ringBuffer.toArray();
  }

  private emit(): void {
    this.onStateChange?.(this.getSnapshot());
  }

  /**
   * Process one camera frame at ~15 Hz. Never grows an unbounded frame queue:
   * frames arriving while an extraction is already in flight are counted and dropped.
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
      this.emit();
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
    this.emit();

    try {
      const detected = await this.extractor.detectFrame(source, stamp);
      if (captureGeneration !== this.generation) {
        this.metrics.staleExtractionsIgnored += 1;
        this.emit();
        return false;
      }

      this.metrics.sampledFrames += 1;
      this.ringBuffer.push({
        timestampMs: detected.timestampMs,
        landmarks: detected.landmarks,
        mask: detected.mask,
        width,
        height,
      });

      const segment = this.segmenter.push(
        detected.timestampMs,
        detected.landmarks,
        detected.mask,
        width,
        height,
      );
      if (segment) {
        this.handleCompletedSegment(segment, captureGeneration, detected.timestampMs);
      } else {
        this.emit();
      }
      return true;
    } finally {
      this.extracting = false;
      this.emit();
    }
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
      this.emit();
      return;
    }

    if (!this.config.ready || !this.config.model_version || !this.config.extractor_id) {
      this.failedAttempt = null;
      this.lastDroppedSegment = {
        attemptId: segment.attemptId,
        reason: 'invalid_frame_count',
        atMs,
      };
      this.emit();
      return;
    }

    const maxFrames = this.config.max_frames ?? DEFAULT_WORD_MAX_FRAMES;
    if (segment.frames.length < 2 || segment.frames.length > maxFrames) {
      this.lastDroppedSegment = {
        attemptId: segment.attemptId,
        reason: 'invalid_frame_count',
        atMs,
      };
      this.emit();
      return;
    }

    const payload = segment.buildPredictRequest({
      modelVersion: this.config.model_version,
      extractorId: this.config.extractor_id,
      featureVersion: this.config.feature_version,
      maxFrames,
    });

    if (this.activeRequest === null && this.failedAttempt === null) {
      this.lastDroppedSegment = null;
      this.dispatchPrediction(segment.attemptId, payload, captureGeneration);
      return;
    }

    if (this.pendingSegment === null) {
      this.lastDroppedSegment = null;
      this.pendingSegment = {
        attemptId: segment.attemptId,
        generation: captureGeneration,
        payload,
      };
      this.emit();
      return;
    }

    this.metrics.droppedQueueFull += 1;
    this.lastDroppedSegment = {
      attemptId: segment.attemptId,
      reason: 'queue_full',
      atMs,
    };
    this.emit();
  }

  private dispatchPrediction(
    attemptId: string,
    payload: WordPredictRequest,
    requestGeneration: number,
  ): void {
    const abortController = new AbortController();
    this.activeRequest = {
      attemptId,
      generation: requestGeneration,
      payload,
      abortController,
    };
    this.failedAttempt = null;
    this.emit();

    const maxBodyBytes = this.config.max_body_bytes ?? DEFAULT_WORD_MAX_BODY_BYTES;
    void this.predictFn(payload, {
      signal: abortController.signal,
      maxBodyBytes,
    })
      .then((response) => {
        if (requestGeneration !== this.generation || this.activeRequest?.attemptId !== attemptId) {
          this.metrics.staleResponsesIgnored += 1;
          this.emit();
          return;
        }
        this.activeRequest = null;
        this.failedAttempt = null;
        this.latestPrediction = response;
        this.onPrediction?.(response);
        this.drainPending(requestGeneration);
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          if (this.activeRequest?.attemptId === attemptId && requestGeneration === this.generation) {
            this.activeRequest = null;
            this.emit();
          }
          return;
        }
        if (requestGeneration !== this.generation || this.activeRequest?.attemptId !== attemptId) {
          this.metrics.staleResponsesIgnored += 1;
          this.emit();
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
        this.emit();
      });
  }

  private drainPending(currentGeneration: number): void {
    const next = this.pendingSegment;
    this.pendingSegment = null;
    if (next && next.generation === currentGeneration) {
      this.dispatchPrediction(next.attemptId, next.payload, next.generation);
      return;
    }
    this.emit();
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
    this.dispatchPrediction(attemptId, payload, this.generation);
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
    this.segmenter.reset();
    this.ringBuffer.clear();
    this.emit();
  }
}
