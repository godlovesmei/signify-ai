import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { WordPredictRequest } from './wordApi';
import {
  manifestToWordConfig,
  runWordOnnxWithSession,
  scoreWordLogits,
  validateBrowserManifest,
  warmupWordOnnxWithSession,
  type WordBrowserManifest,
} from './wordOnnxSession';

const MANIFEST_PATH = resolve(
  __dirname,
  '../../public/models/bisindo-words/manifest.json',
);
const ONNX_PATH = resolve(
  __dirname,
  '../../public/models/bisindo-words/v3/model.onnx',
);
const PARITY_PATH = resolve(
  __dirname,
  '../../tests/fixtures/word_v3_bigru_parity.json',
);

describe('wordOnnxSession', () => {
  it('validates the published temporal-v3-bigru manifest and matches the ONNX SHA-256 checksum on disk', () => {
    const rawManifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
    const manifest = validateBrowserManifest(rawManifest);
    expect(manifest.model_version).toBe('temporal-v3-bigru');
    expect(manifest.architecture).toBe('bigru_attn');
    expect(manifest.release_stage).toBe('validated');
    expect(manifest.feature_version).toBe('bisindo.xy49.v2');
    expect(manifest.input_size).toBe(337);
    expect(manifest.policy.temperature).toBe(0.675);
    expect(manifest.policy.threshold).toBe(0.5);
    expect(manifest.policy.margin).toBe(0.0);
    expect(manifest.policy.energy_threshold).toBe(-5.7943);
    expect(manifest.policy.ood_validated).toBe(true);

    const onnxBytes = readFileSync(ONNX_PATH);
    expect(onnxBytes.byteLength).toBe(manifest.onnx_bytes);
    const sha = createHash('sha256').update(onnxBytes).digest('hex');
    expect(sha).toBe(manifest.onnx_sha256);

    const config = manifestToWordConfig(manifest);
    expect(config.ready).toBe(true);
    expect(config.event_store_ready).toBe(true);
    expect(config.inference_device).toBe('browser-onnx');
    expect(config.stream.segmentation.version).toBe('motion-endpoint.v2');
    expect(config.stream.segmentation.tracking_gap_ms).toBe(350);
    expect(config.stream.segmentation.minimum_segment_ms).toBe(600);
    expect(config.stream.segmentation.end_pause_ms).toBe(320);
    expect(config.stream.segmentation.hand_exit_commit_ms).toBe(300);
    expect(config.stream.segmentation.hand_exit_anchor_last_hand).toBe(true);
    expect(config.stream.segmentation.bypass_rearm_on_hand_exit).toBe(true);
    expect(config.stream.segmentation.min_peak_velocity).toBe(0.45);
    expect(config.stream.segmentation.min_active_frames).toBe(2);
  });

  it('rejects tampered manifests and scores temperature + energy OOD thresholds accurately', () => {
    expect(() => validateBrowserManifest({ model_version: 'x' })).toThrow();
    expect(() =>
      validateBrowserManifest({
        model_version: 'temporal-v2',
        architecture: 'lstm',
        feature_version: 'bisindo.xy49.v2',
        input_size: 337,
        onnx_path: 'https://evil.example/model.onnx',
        onnx_sha256: 'a'.repeat(64),
        extractor_id: 'b'.repeat(64),
        labels: Array.from({ length: 40 }, (_, i) => `W${i}`),
        policy: { threshold: 0.5, margin: 0, status: 'development_only' },
      }),
    ).toThrow();

    const labels = Array.from({ length: 40 }, (_, i) => `Word-${i}`);
    const logits = new Float32Array(40);
    logits[11] = 5.0;

    const accepted = scoreWordLogits(logits, labels, {
      threshold: 0.5,
      margin: 0.1,
      temperature: 1.0,
      energy_threshold: null,
    });
    expect(accepted.recognized).toBe(true);
    expect(accepted.first).toBe(11);
    expect(accepted.top_k).toHaveLength(3);

    const oodRejected = scoreWordLogits(logits, labels, {
      threshold: 0.5,
      margin: 0.1,
      temperature: 1.0,
      energy_threshold: -8.0,
    });
    expect(oodRejected.recognized).toBe(false);
    expect(oodRejected.reason).toBe('high_ood_energy');
  });

  it('runs browser preprocessing + ONNX session contract and matches Python parity sample decisions', async () => {
    const manifest = validateBrowserManifest(
      JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')),
    ) as WordBrowserManifest;
    const parity = JSON.parse(readFileSync(PARITY_PATH, 'utf8')) as {
      samples: Array<{
        id: string;
        label: string;
        width: number;
        height: number;
        timestamps_ms: number[];
        landmarks: [number, number][][];
        mask: (0 | 1)[][];
        expected_steps: number;
        expected_logits: number[];
      }>;
    };

    const sample = parity.samples[0];
    class FakeTensor {
      constructor(
        public type: string,
        public data: Float32Array,
        public dims: readonly number[],
      ) {}
    }
    const runMock = vi.fn().mockResolvedValue({
      logits: {
        data: new Float32Array(sample.expected_logits),
        dims: [1, 40],
      },
    });
    const fakeOrt = { Tensor: FakeTensor } as unknown as Parameters<
      typeof runWordOnnxWithSession
    >[0];
    const fakeSession = {
      outputNames: ['logits'],
      run: runMock,
    } as unknown as Parameters<typeof runWordOnnxWithSession>[1];

    const payload: WordPredictRequest = {
      attempt_id: '11111111-1111-4111-8111-111111111111',
      model_version: manifest.model_version,
      feature_version: manifest.feature_version,
      extractor_id: manifest.extractor_id,
      final: true,
      orientation: 'unmirrored',
      width: sample.width,
      height: sample.height,
      timestamps_ms: sample.timestamps_ms,
      landmarks: sample.landmarks,
      mask: sample.mask,
    };

    const result = await runWordOnnxWithSession(fakeOrt, fakeSession, manifest, payload);
    expect(result.decision).toBe('RECOGNIZED');
    expect(result.label).toBe(sample.label);
    expect(result.energy).not.toBeNull();
    expect(result.preprocess_ms).toBeGreaterThanOrEqual(0);
    expect(runMock).toHaveBeenCalledTimes(1);

    // Invalid sequence (no hands) returns INVALID_INPUT without invoking ONNX session.
    const invalidRes = await runWordOnnxWithSession(fakeOrt, fakeSession, manifest, {
      ...payload,
      mask: payload.mask.map((row) => row.map(() => 0 as 0 | 1)),
    });
    expect(invalidRes.decision).toBe('INVALID_INPUT');
    expect(invalidRes.reason).toBe('no_hands');
    expect(runMock).toHaveBeenCalledTimes(1);

    // Mismatched contract throws 409.
    await expect(
      runWordOnnxWithSession(fakeOrt, fakeSession, manifest, {
        ...payload,
        model_version: 'stale-v0',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'model_contract_mismatch' });

    // Warmup runs one dummy [1, 8, input_size] inference cleanly.
    const warmup = await warmupWordOnnxWithSession(fakeOrt, fakeSession, manifest);
    expect(warmup.modelVersion).toBe(manifest.model_version);
    expect(warmup.warmupMs).toBeGreaterThanOrEqual(0);
    expect(runMock).toHaveBeenCalledTimes(2);
    const warmupInputs = runMock.mock.calls[1][0] as { values: FakeTensor; valid_mask: FakeTensor };
    expect(warmupInputs.values.dims).toEqual([1, 8, manifest.input_size]);
    expect(warmupInputs.valid_mask.dims).toEqual([1, 8]);
  });
});
