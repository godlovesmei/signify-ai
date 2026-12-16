import { describe, expect, it, vi } from 'vitest';

import { WordApiError, type WordConfigResponse, type WordPredictionResponse } from './wordApi';
import { WordFrameRingBuffer } from './wordRingBuffer';
import { WordStreamController, type WordPredictFn } from './wordStreamController';
import { SEGMENTATION_DEFAULTS, SEGMENTATION_V2_DEFAULTS } from './wordSegmenter';

function makeConfig(): WordConfigResponse {
  return {
    ready: true,
    task: 'isolated_words_automatic_segments',
    model_version: 'baseline-v1',
    architecture: 'lstm',
    labels: ['Halo', 'Makan'],
    preprocess: {},
    feature_version: 'bisindo.xy49.v1',
    extractor: { runtime: 'mediapipe-tasks-python' },
    extractor_id: 'a'.repeat(64),
    policy: { threshold: 0.8, margin: 0.15, status: 'development_only' },
    release_stage: 'experimental',
    stream: {
      segmentation_location: 'browser',
      unit: 'one final segment per attempt_id',
      per_word_buttons: false,
      single_hand_is_valid: true,
      segmentation: SEGMENTATION_DEFAULTS,
    },
    inference_device: 'cpu',
    max_frames: 150,
    max_body_bytes: 524_288,
    event_store_ready: true,
  };
}

function makeFrameLandmarks(handPresent: boolean, handX = 0.45): { landmarks: Float32Array; mask: Uint8Array } {
  const landmarks = new Float32Array(49 * 2);
  const mask = new Uint8Array(49);
  landmarks[43 * 2] = 0.4;
  landmarks[43 * 2 + 1] = 0.3;
  landmarks[44 * 2] = 0.6;
  landmarks[44 * 2 + 1] = 0.3;
  mask[43] = 1;
  mask[44] = 1;
  if (handPresent) {
    for (let i = 0; i < 21; i += 1) {
      landmarks[i * 2] = handX + i * 0.002;
      landmarks[i * 2 + 1] = 0.5 + (i % 4) * 0.002;
      mask[i] = 1;
    }
  }
  return { landmarks, mask };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeResponse(attemptId: string, label = 'Halo'): WordPredictionResponse {
  return {
    attempt_id: attemptId,
    event_id: crypto.randomUUID(),
    created_at: new Date().toISOString(),
    replayed: false,
    model_version: 'baseline-v1',
    feature_version: 'bisindo.xy49.v1',
    policy_status: 'development_only',
    release_stage: 'experimental',
    decision: 'RECOGNIZED',
    label,
    class_index: 0,
    confidence: 0.96,
    margin: 0.9,
    reason: null,
    top_k: [{ label, confidence: 0.96 }],
    quality: null,
    inference_ms: 1.0,
    processing_ms: 4.5,
  };
}

async function emitValidWordAndRearm(
  controller: WordStreamController,
  startMs: number,
  setPhase: (handPresent: boolean, handX: number) => void,
): Promise<number> {
  const dt = 1000 / 15;
  let t = startMs;
  // Move hand across 10 frames (~600ms) -> triggers COLLECTING
  for (let i = 0; i < 10; i += 1) {
    setPhase(true, 0.4 + i * 0.025);
    await controller.processFrame({} as TexImageSource, t, 640, 480);
    t += dt;
  }
  // Hold pose for 8 frames (~467ms >= 400ms end_pause) -> emits valid end_pause segment
  for (let i = 0; i < 8; i += 1) {
    setPhase(true, 0.625);
    await controller.processFrame({} as TexImageSource, t, 640, 480);
    t += dt;
  }
  // Neutral pause >= 200ms -> re-arms WAIT_REARM -> WAITING
  for (let i = 0; i < 5; i += 1) {
    setPhase(false, 0.625);
    await controller.processFrame({} as TexImageSource, t, 640, 480);
    t += dt;
  }
  return t;
}

describe('WordFrameRingBuffer', () => {
  it('stores fixed capacity with defensive copies and overwrites oldest frames', () => {
    const buffer = new WordFrameRingBuffer(3);
    const lm = new Float32Array(98);
    const mk = new Uint8Array(49);

    for (let i = 0; i < 5; i += 1) {
      lm[0] = i;
      mk[0] = i % 2;
      buffer.push({ timestampMs: i * 100, landmarks: lm, mask: mk, width: 640, height: 480 });
    }
    lm[0] = 999;

    expect(buffer.size).toBe(3);
    expect(buffer.overwrittenCount).toBe(2);
    expect(buffer.toArray().map((f) => f.timestampMs)).toEqual([200, 300, 400]);
    expect(buffer.latest()?.landmarks[0]).toBe(4);
    buffer.clear();
    expect(buffer.size).toBe(0);
    expect(buffer.latest()).toBeNull();
  });
});

describe('WordStreamController', () => {
  it('enforces single active extraction, drops excess frames, and limits predict queue to 1 active + 1 pending', async () => {
    let nextFrame = makeFrameLandmarks(true, 0.4);
    const extractionGate = deferred<ReturnType<typeof makeFrameLandmarks>>();
    let blockNextExtraction = false;

    const extractor = {
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => {
        if (blockNextExtraction) {
          blockNextExtraction = false;
          return extractionGate.promise.then((data) => ({
            ...data,
            timestampMs,
            detectMs: 5,
          }));
        }
        return { ...nextFrame, timestampMs, detectMs: 5 };
      }),
    };

    const requests: Array<{
      attemptId: string;
      deferred: ReturnType<typeof deferred<WordPredictionResponse>>;
    }> = [];
    const predictFn: WordPredictFn = vi.fn((payload) => {
      const def = deferred<WordPredictionResponse>();
      requests.push({ attemptId: payload.attempt_id, deferred: def });
      return def.promise;
    });

    const controller = new WordStreamController({
      config: makeConfig(),
      extractor,
      predictFn,
    });

    // Busy extraction drops incoming frame instead of queuing unboundedly.
    blockNextExtraction = true;
    const inFlight = controller.processFrame({} as TexImageSource, 0, 640, 480);
    expect(await controller.processFrame({} as TexImageSource, 70, 640, 480)).toBe(false);
    expect(controller.getSnapshot().metrics.droppedWhileExtracting).toBe(1);
    extractionGate.resolve(makeFrameLandmarks(false, 0.4));
    await inFlight;

    // Frame faster than 15 Hz is skipped cleanly.
    expect(await controller.processFrame({} as TexImageSource, 10, 640, 480)).toBe(false);

    // Emit 3 valid segments cleanly without waiting for HTTP responses.
    let cursor = 200;
    for (let word = 0; word < 3; word += 1) {
      cursor = await emitValidWordAndRearm(controller, cursor, (present, x) => {
        nextFrame = makeFrameLandmarks(present, x);
      });
    }

    // Predict queue holds 1 active + 1 pending; 3rd segment explicitly flagged queue_full.
    expect(requests).toHaveLength(1);
    const snap = controller.getSnapshot();
    expect(snap.isPredicting).toBe(true);
    expect(snap.hasPendingSegment).toBe(true);
    expect(snap.metrics.droppedQueueFull).toBe(1);
    expect(snap.lastDroppedSegment?.reason).toBe('queue_full');

    // Resolving active request immediately dispatches the pending segment.
    requests[0].deferred.resolve(makeResponse(requests[0].attemptId, 'Halo'));
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(controller.getSnapshot().latestPrediction?.label).toBe('Halo');
    expect(controller.getSnapshot().hasPendingSegment).toBe(false);

    requests[1].deferred.resolve(makeResponse(requests[1].attemptId, 'Makan'));
    await vi.waitFor(() => expect(controller.getSnapshot().isPredicting).toBe(false));
    expect(controller.getSnapshot().latestPrediction?.label).toBe('Makan');
  });

  it('preserves attempt_id on retry and discards stale responses after session reset', async () => {
    let nextFrame = makeFrameLandmarks(true, 0.45);
    const extractor = {
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => ({
        ...nextFrame,
        timestampMs,
        detectMs: 3,
      })),
    };

    const requests: Array<{
      attemptId: string;
      deferred: ReturnType<typeof deferred<WordPredictionResponse>>;
      signal?: AbortSignal;
    }> = [];
    const predictFn: WordPredictFn = vi.fn((payload, options) => {
      const def = deferred<WordPredictionResponse>();
      requests.push({ attemptId: payload.attempt_id, deferred: def, signal: options?.signal });
      return def.promise;
    });

    const controller = new WordStreamController({
      config: makeConfig(),
      extractor,
      predictFn,
    });

    await emitValidWordAndRearm(controller, 0, (present, x) => {
      nextFrame = makeFrameLandmarks(present, x);
    });

    await vi.waitFor(() => expect(requests).toHaveLength(1));
    const originalAttemptId = requests[0].attemptId;

    // Simulate 504 timeout -> failedAttempt retains exact attempt_id for retry.
    requests[0].deferred.reject(new WordApiError(504, 'inference_timeout', true));
    await vi.waitFor(() => expect(controller.getSnapshot().failedAttempt).not.toBeNull());
    expect(controller.getSnapshot().failedAttempt?.attemptId).toBe(originalAttemptId);

    expect(controller.retryLastFailed()).toBe(true);
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    expect(requests[1].attemptId).toBe(originalAttemptId);

    // Reset session while retry is still in flight -> aborts & bumps generation; late resolution ignored!
    controller.resetSession();
    expect(requests[1].signal?.aborted).toBe(true);
    requests[1].deferred.resolve(makeResponse(originalAttemptId, 'StaleWord'));
    await Promise.resolve();

    const snap = controller.getSnapshot();
    expect(snap.generation).toBe(1);
    expect(snap.latestPrediction).toBeNull();
    expect(snap.metrics.staleResponsesIgnored).toBe(1);
  });

  it('flags invalid tracking_lost segments without calling predict and handles non-retryable failures', async () => {
    let nextFrame = makeFrameLandmarks(true, 0.45);
    const extractor = {
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => ({
        ...nextFrame,
        timestampMs,
        detectMs: 3,
      })),
    };
    const predictFn: WordPredictFn = vi.fn(async () => {
      throw new WordApiError(409, 'model_contract_mismatch', false);
    });

    const controller = new WordStreamController({
      config: makeConfig(),
      extractor,
      predictFn,
    });

    const dt = 1000 / 15;
    let t = 0;
    // Start moving -> drop hands for >200ms -> emits invalid tracking_lost segment
    for (let i = 0; i < 4; i += 1) {
      nextFrame = makeFrameLandmarks(true, 0.4 + i * 0.05);
      await controller.processFrame({} as TexImageSource, t, 640, 480);
      t += dt;
    }
    for (let i = 0; i < 5; i += 1) {
      nextFrame = makeFrameLandmarks(false, 0.55);
      await controller.processFrame({} as TexImageSource, t, 640, 480);
      t += dt;
    }

    expect(predictFn).not.toHaveBeenCalled();
    expect(controller.getSnapshot().lastDroppedSegment?.reason).toBe('tracking_lost');
    expect(controller.getSnapshot().segmenterState).toBe('WAIT_REARM');

    // Neutral pause >= 200ms re-arms WAIT_REARM -> WAITING before the next sign.
    nextFrame = makeFrameLandmarks(false, 0.55);
    for (let i = 0; i < 5; i += 1) {
      await controller.processFrame({} as TexImageSource, t, 640, 480);
      t += dt;
    }
    expect(controller.getSnapshot().segmenterState).toBe('WAITING');

    // Emit a valid segment that receives a non-retryable 409.
    t = await emitValidWordAndRearm(controller, t, (present, x) => {
      nextFrame = makeFrameLandmarks(present, x);
    });
    await vi.waitFor(() => expect(controller.getSnapshot().failedAttempt).not.toBeNull());
    expect(controller.getSnapshot().failedAttempt?.retryable).toBe(false);
    expect(controller.retryLastFailed()).toBe(false);
    controller.dismissFailedAttempt();
    expect(controller.getSnapshot().failedAttempt).toBeNull();
  });

  it('tracks E2E latency including endpointing wait, rolling FPS, cold start, and exports benchmark JSON', async () => {
    let nextFrame = makeFrameLandmarks(false, 0.45);
    const extractor = {
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => ({
        ...nextFrame,
        timestampMs,
        detectMs: 8.5,
      })),
    };
    const predictFn: WordPredictFn = vi.fn(async (payload) =>
      makeResponse(payload.attempt_id, 'Terima Kasih'),
    );
    const onPrediction = vi.fn();

    const controller = new WordStreamController({
      config: makeConfig(),
      extractor,
      predictFn,
      onPrediction,
      coldStartMs: 412.34,
    });

    await emitValidWordAndRearm(controller, 0, (present, x) => {
      nextFrame = makeFrameLandmarks(present, x);
    });
    await vi.waitFor(() => expect(onPrediction).toHaveBeenCalledTimes(1));

    const snap = controller.getSnapshot();
    expect(snap.metrics.coldStartMs).toBe(412.34);
    expect(snap.metrics.extractFps).toBeGreaterThan(10);
    expect(snap.metrics.extractMsP95).toBe(8.5);
    expect(snap.metrics.lastEndpointWaitMs).toBeGreaterThanOrEqual(400);
    expect(snap.metrics.lastE2eMs).toBeGreaterThanOrEqual(400);
    expect(snap.metrics.e2eMsP50).toBeGreaterThanOrEqual(400);
    expect(snap.metrics.e2eMsP95).toBeGreaterThanOrEqual(400);
    expect(snap.metrics.completedAttempts).toBe(1);

    const exported = controller.exportBenchmarkSession({ runtimeKind: 'worker' });
    expect(exported.format).toBe('signify-word-benchmark-v1');
    expect(exported.runtimeKind).toBe('worker');
    expect(exported.attempts).toHaveLength(1);
    expect(exported.attempts[0].label).toBe('Terima Kasih');
    expect(exported.attempts[0].endpointWaitMs).toBeGreaterThanOrEqual(400);
    expect(exported.attempts[0].e2eMs).toBeGreaterThanOrEqual(400);
  });

  it('does not trigger UI emits on droppedWhileExtracting and reports accurate hand_exit endpointWaitMs and telemetry breakdown', async () => {
    let nextFrame = makeFrameLandmarks(false, 0.45);
    const gate = deferred<ReturnType<typeof makeFrameLandmarks>>();
    let blockOnce = true;

    const extractor = {
      delegate: 'CPU' as const,
      poseStride: 2,
      inputResolution: '320×240',
      webglRenderer: 'ANGLE (NVIDIA GeForce RTX 4050)',
      fallbackReason: 'gpu_init_failed',
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => {
        if (blockOnce) {
          blockOnce = false;
          return gate.promise.then((data) => ({
            ...data,
            timestampMs,
            detectMs: 52,
            bitmapIpcMs: 4.5,
            poseStride: 2,
            inputResolution: '320×240',
          }));
        }
        return {
          ...nextFrame,
          timestampMs,
          detectMs: 14,
          bitmapIpcMs: 3.2,
          poseStride: 2,
          inputResolution: '320×240',
        };
      }),
    };

    const predictFn: WordPredictFn = vi.fn(async (payload) => ({
      ...makeResponse(payload.attempt_id, 'Kemana'),
      preprocess_ms: 0.35,
      inference_ms: 1.4,
      processing_ms: 1.75,
    }));
    const onStateChange = vi.fn();
    const onPrediction = vi.fn();
    const config = makeConfig();
    config.stream.segmentation = SEGMENTATION_V2_DEFAULTS;

    const controller = new WordStreamController({
      config,
      extractor,
      predictFn,
      onStateChange,
      onPrediction,
    });

    // 1) Busy extraction drops incoming frames WITHOUT emitting UI re-renders
    const inFlight = controller.processFrame({} as TexImageSource, 0, 640, 480);
    const callsBeforeDrop = onStateChange.mock.calls.length;
    expect(await controller.processFrame({} as TexImageSource, 70, 640, 480)).toBe(false);
    expect(await controller.processFrame({} as TexImageSource, 140, 640, 480)).toBe(false);
    expect(onStateChange.mock.calls.length).toBe(callsBeforeDrop);
    expect(controller.getSnapshot().metrics.droppedWhileExtracting).toBe(2);

    gate.resolve(makeFrameLandmarks(false, 0.45));
    await inFlight;
    expect(controller.getLatestRingBufferFrame()?.timestampMs).toBe(0);

    // 2) Perform a natural sign and lower hand out of frame -> hand_exit commit
    const dt = 1000 / 15;
    let t = 200;
    for (let i = 0; i < 14; i += 1) {
      nextFrame = makeFrameLandmarks(true, 0.42 + i * 0.02);
      await controller.processFrame({} as TexImageSource, t, 640, 480);
      t += dt;
    }
    for (let i = 0; i < 6; i += 1) {
      nextFrame = makeFrameLandmarks(false, 0.7);
      await controller.processFrame({} as TexImageSource, t, 640, 480);
      t += dt;
    }

    await vi.waitFor(() => expect(onPrediction).toHaveBeenCalledTimes(1));
    const snap = controller.getSnapshot();
    expect(snap.segmenterState).toBe('WAITING');
    expect(snap.metrics.lastCommitReason).toBe('hand_exit');
    expect(snap.metrics.lastEndpointWaitMs).toBeGreaterThanOrEqual(300);
    expect(snap.metrics.lastPreprocessMs).toBe(0.35);
    expect(snap.metrics.lastOnnxMs).toBe(1.4);
    expect(snap.metrics.bitmapIpcMsP50).toBeGreaterThan(0);
    expect(snap.metrics.bitmapIpcMsP95).toBeGreaterThan(0);
    expect(snap.metrics.extractorDelegate).toBe('CPU');
    expect(snap.metrics.extractorInputResolution).toBe('320×240');
    expect(snap.metrics.webglRenderer).toBe('ANGLE (NVIDIA GeForce RTX 4050)');
    expect(snap.metrics.delegateFallbackReason).toBe('gpu_init_failed');

    const exported = controller.exportBenchmarkSession({ runtimeKind: 'worker' });
    expect(exported.extractorDelegate).toBe('CPU');
    expect(exported.extractorInputResolution).toBe('320×240');
    expect(exported.webglRenderer).toBe('ANGLE (NVIDIA GeForce RTX 4050)');
    expect(exported.delegateFallbackReason).toBe('gpu_init_failed');
    expect(exported.attempts).toHaveLength(1);
    expect(exported.attempts[0].commitReason).toBe('hand_exit');
    expect(exported.attempts[0].endpointWaitMs).toBeGreaterThanOrEqual(300);
    expect(exported.attempts[0].preprocessMs).toBe(0.35);
    expect(exported.attempts[0].inferenceMs).toBe(1.4);
  });

  it('clears frameArrivalWindow on resetSession and ignores multi-second tab-hidden gaps in extractFps', async () => {
    const extractor = {
      detectFrame: vi.fn((_source: TexImageSource, timestampMs: number) => ({
        ...makeFrameLandmarks(false, 0.45),
        timestampMs,
        detectMs: 12,
      })),
    };
    const controller = new WordStreamController({
      config: makeConfig(),
      extractor,
      predictFn: vi.fn(),
    });

    const dt = 1000 / 15;
    for (let i = 0; i < 10; i += 1) {
      await controller.processFrame({} as TexImageSource, i * dt, 640, 480);
    }
    expect(controller.getSnapshot().metrics.extractFps).toBeGreaterThanOrEqual(14.5);

    // Simulate switching tabs for 15 seconds (document.hidden -> resetSession())
    controller.resetSession();
    // Preserves last valid extractFps snapshot when session resets
    expect(controller.getSnapshot().metrics.extractFps).toBeGreaterThanOrEqual(14.5);

    // Resume at +15,000 ms with steady 15 Hz frames -> extractFps must NOT collapse to ~5 fps
    const resumeAt = 15_000;
    for (let i = 0; i < 10; i += 1) {
      await controller.processFrame({} as TexImageSource, resumeAt + i * dt, 640, 480);
    }
    expect(controller.getSnapshot().metrics.extractFps).toBeGreaterThanOrEqual(14.5);
  });
});
