// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as ort from 'onnxruntime-web/webgpu';
import { describe, expect, it } from 'vitest';
import type { WordPredictRequest } from './wordApi';
import {
  runWordOnnxWithSession,
  scoreWordLogits,
  validateBrowserManifest,
  warmupWordOnnxWithSession,
} from './wordOnnxSession';
import { preprocessWordSequence } from './wordPreprocess';

interface ParityFixture {
  model_version: string;
  architecture: string;
  feature_version: string;
  input_size: number;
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
}

const MANIFEST_PATH = resolve(
  __dirname,
  '../../public/models/bisindo-words/manifest.json',
);
const ONNX_PATH = resolve(
  __dirname,
  '../../public/models/bisindo-words/v3/model.onnx',
);
const ORT_PUBLIC_DIR = resolve(__dirname, '../../public/ort');
const PARITY_PATH = resolve(
  __dirname,
  '../../tests/fixtures/word_v3_bigru_parity.json',
);

describe('wordOnnxParity (real onnxruntime-web WASM)', () => {
  it('runs bigru_attn opset 17 in real onnxruntime-web WASM with 16/16 decision parity vs PyTorch', async () => {
    const manifest = validateBrowserManifest(
      JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')),
    );
    const parity = JSON.parse(readFileSync(PARITY_PATH, 'utf8')) as ParityFixture;

    expect(manifest.model_version).toBe('temporal-v3-bigru');
    expect(manifest.architecture).toBe('bigru_attn');
    expect(parity.model_version).toBe(manifest.model_version);
    expect(parity.samples).toHaveLength(16);

    const onnxBytes = readFileSync(ONNX_PATH);
    expect(onnxBytes.byteLength).toBe(manifest.onnx_bytes);
    const actualSha = createHash('sha256').update(onnxBytes).digest('hex');
    expect(actualSha).toBe(manifest.onnx_sha256);

    // Point ORT WASM loader directly to the shipped public/ort/ WASM assets.
    ort.env.wasm.wasmPaths = `${pathToFileURL(ORT_PUBLIC_DIR).href}/`;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;

    const session = await ort.InferenceSession.create(new Uint8Array(onnxBytes), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });

    try {
      expect(session.inputNames).toEqual(['values', 'valid_mask']);
      expect(session.outputNames).toEqual(['logits']);

      // Warmup with dynamic [1, 8, 337] input matching browser cold-start path.
      const warmup = await warmupWordOnnxWithSession(ort, session, manifest);
      expect(warmup.modelVersion).toBe('temporal-v3-bigru');
      expect(warmup.warmupMs).toBeGreaterThanOrEqual(0);

      let maxAbsLogitDiff = 0;
      let maxAbsEnergyDiff = 0;
      let agreedCount = 0;
      let recognizedCount = 0;

      for (const sample of parity.samples) {
        // 1. Direct logit parity: TypeScript preprocessWordSequence -> real ORT WASM -> compare raw logits vs PyTorch.
        const pre = preprocessWordSequence(
          sample.landmarks,
          sample.mask,
          sample.timestamps_ms,
          sample.width,
          sample.height,
          manifest.feature_version,
        );
        expect(pre.steps, sample.id).toBe(sample.expected_steps);

        const valuesTensor = new ort.Tensor('float32', pre.values, [
          1,
          pre.steps,
          pre.featureCount,
        ]);
        const validMask = new Float32Array(pre.steps).fill(1);
        const maskTensor = new ort.Tensor('float32', validMask, [1, pre.steps]);

        const rawOutputs = await session.run({
          values: valuesTensor,
          valid_mask: maskTensor,
        });
        const logits = rawOutputs.logits.data as Float32Array;
        expect(logits.length, sample.id).toBe(manifest.labels.length);

        for (let i = 0; i < logits.length; i += 1) {
          const diff = Math.abs(logits[i] - sample.expected_logits[i]);
          if (diff > maxAbsLogitDiff) maxAbsLogitDiff = diff;
        }

        // 2. End-to-end runWordOnnxWithSession + scoreWordLogits policy parity vs PyTorch expected_logits.
        const payload: WordPredictRequest = {
          attempt_id: `11111111-1111-4111-8111-${String(agreedCount + 1).padStart(12, '0')}`,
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
        const wasmResult = await runWordOnnxWithSession(ort, session, manifest, payload);
        const pyScored = scoreWordLogits(
          sample.expected_logits,
          manifest.labels,
          manifest.policy,
        );
        const expectedDecision = pyScored.recognized ? 'RECOGNIZED' : 'UNRECOGNIZED';
        const expectedLabel = pyScored.recognized ? manifest.labels[pyScored.first] : null;

        expect(wasmResult.decision, sample.id).toBe(expectedDecision);
        expect(wasmResult.label, sample.id).toBe(expectedLabel);
        expect(wasmResult.reason, sample.id).toBe(pyScored.reason);
        expect(wasmResult.energy, sample.id).not.toBeNull();
        const energyDiff = Math.abs((wasmResult.energy ?? 0) - pyScored.energy);
        if (energyDiff > maxAbsEnergyDiff) maxAbsEnergyDiff = energyDiff;
        expect(energyDiff, sample.id).toBeLessThanOrEqual(1e-3);

        if (wasmResult.decision === 'RECOGNIZED') recognizedCount += 1;
        agreedCount += 1;
      }

      console.info(
        `[onnxruntime-web WASM parity] model=${manifest.model_version} arch=${manifest.architecture} ` +
          `decision_agreement=${agreedCount}/${parity.samples.length} recognized=${recognizedCount} ` +
          `max_abs_logit_diff=${maxAbsLogitDiff.toExponential(3)} max_abs_energy_diff=${maxAbsEnergyDiff.toExponential(3)}`,
      );

      expect(agreedCount).toBe(parity.samples.length);
      expect(maxAbsLogitDiff).toBeLessThan(5e-4);
    } finally {
      await session.release();
    }
  }, 30_000);
});
