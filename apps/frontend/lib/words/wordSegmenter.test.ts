import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  AutomaticWordSegmenter,
  SEGMENTATION_DEFAULTS,
  SEGMENTATION_V2_DEFAULTS,
  mergeSegmentationConfig,
} from './wordSegmenter';

interface ReplayScenario {
  name: string;
  width: number;
  height: number;
  config: Partial<typeof SEGMENTATION_DEFAULTS> | null;
  steps: Array<{
    timestamp_ms: number;
    landmarks: number[][];
    mask: number[];
    expected_state: 'WAITING' | 'COLLECTING' | 'WAIT_REARM';
    emitted: boolean;
  }>;
  expected_segments: Array<{
    valid: boolean;
    reason: string;
    frame_count: number;
    timestamps_ms: number[];
    first_frame_timestamp_ms: number;
    last_frame_timestamp_ms: number;
    first_point_0: [number, number];
    last_point_0: [number, number];
  }>;
}

const FIXTURE_PATH = resolve(
  __dirname,
  '../../../backend/tests/words/fixtures/segmentation_replay.json',
);
const MANIFEST_PATH = resolve(
  __dirname,
  '../../public/models/bisindo-words/manifest.json',
);

describe('AutomaticWordSegmenter', () => {
  it('matches Python AutomaticSegmenter identically on every shared replay fixture', () => {
    const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as {
      defaults: typeof SEGMENTATION_DEFAULTS;
      scenarios: ReplayScenario[];
    };
    expect(fixture.defaults).toEqual(SEGMENTATION_DEFAULTS);
    expect(fixture.scenarios.length).toBeGreaterThanOrEqual(6);

    for (const scenario of fixture.scenarios) {
      const segmenter = new AutomaticWordSegmenter(scenario.config);
      const emitted: ReplayScenario['expected_segments'] = [];

      for (const step of scenario.steps) {
        const segment = segmenter.push(
          step.timestamp_ms,
          step.landmarks,
          step.mask,
          scenario.width,
          scenario.height,
        );
        expect(segmenter.state, `${scenario.name} at t=${step.timestamp_ms}`).toBe(
          step.expected_state,
        );
        expect(segment !== null, `${scenario.name} emit at t=${step.timestamp_ms}`).toBe(
          step.emitted,
        );
        if (segment) {
          emitted.push({
            valid: segment.valid,
            reason: segment.reason,
            frame_count: segment.frames.length,
            timestamps_ms: segment.frames.map((frame) =>
              Number((frame.timestampMs - segment.frames[0].timestampMs).toFixed(6)),
            ),
            first_frame_timestamp_ms: segment.frames[0].timestampMs,
            last_frame_timestamp_ms: segment.frames[segment.frames.length - 1].timestampMs,
            first_point_0: [
              Number(segment.frames[0].xy[0].toFixed(6)),
              Number(segment.frames[0].xy[1].toFixed(6)),
            ],
            last_point_0: [
              Number(segment.frames[segment.frames.length - 1].xy[0].toFixed(6)),
              Number(segment.frames[segment.frames.length - 1].xy[1].toFixed(6)),
            ],
          });

          if (segment.valid) {
            const payload = segment.buildPredictRequest({
              modelVersion: 'baseline-v1',
              extractorId: 'a'.repeat(64),
            });
            expect(payload.attempt_id).toBe(segment.attemptId);
            expect(payload.final).toBe(true);
            expect(payload.orientation).toBe('unmirrored');
            expect(payload.timestamps_ms[0]).toBe(0);
            expect(payload.landmarks).toHaveLength(segment.frames.length);
            expect(payload.mask).toHaveLength(segment.frames.length);
          }
        }
      }

      expect(emitted, scenario.name).toEqual(scenario.expected_segments);
    }
  });

  it('rejects non-monotonic timestamps, dimension changes, and out-of-range inputs', () => {
    const segmenter = new AutomaticWordSegmenter();
    const xy = new Float32Array(49 * 2);
    const mask = new Uint8Array(49);

    segmenter.push(100, xy, mask, 640, 480);
    expect(() => segmenter.push(100, xy, mask, 640, 480)).toThrow(/strictly increase/i);
    expect(() => segmenter.push(167, xy, mask, 800, 600)).toThrow(/dimensions/i);

    segmenter.reset();
    expect(segmenter.state).toBe('WAITING');
    expect(segmenter.frames).toEqual([]);
    expect(() => segmenter.push(167, xy, mask, 800, 600)).not.toThrow();
    expect(() => segmenter.push(200, xy, mask, 10, 480)).toThrow(/Invalid stream frame/i);

    const merged = mergeSegmentationConfig({ prebuffer_ms: -5, start_frames: 3 });
    expect(merged.prebuffer_ms).toBe(SEGMENTATION_DEFAULTS.prebuffer_ms);
    expect(merged.start_frames).toBe(3);
  });

  it('does not damp single-hand motion velocity when the non-dominant hand rests visibly in frame', () => {
    const segmenter = new AutomaticWordSegmenter();
    const makeFrame = (rightX: number) => {
      const xy = new Float32Array(49 * 2);
      const mask = new Uint8Array(49);
      // Shoulders (indices 43 & 44) separated by 200 px at 640x480
      xy[43 * 2] = 0.35;
      xy[43 * 2 + 1] = 0.5;
      xy[44 * 2] = 0.6625;
      xy[44 * 2 + 1] = 0.5;
      mask[43] = 1;
      mask[44] = 1;
      // Left hand (0..20) completely stationary
      for (let i = 0; i < 21; i += 1) {
        xy[i * 2] = 0.25;
        xy[i * 2 + 1] = 0.8;
        mask[i] = 1;
      }
      // Right hand (21..41) moves along X
      for (let i = 21; i < 42; i += 1) {
        xy[i * 2] = rightX;
        xy[i * 2 + 1] = 0.55;
        mask[i] = 1;
      }
      return { xy, mask };
    };

    const stepMs = 1000 / 15;
    let idx = 0;
    // Settle initial presence segment and rearm back to WAITING while both hands remain visible
    let firstSeg = null;
    for (; idx < 25 && !firstSeg; idx += 1) {
      const { xy, mask } = makeFrame(0.65);
      firstSeg = segmenter.push(idx * stepMs, xy, mask, 640, 480);
    }
    expect(firstSeg?.valid).toBe(true);
    while (segmenter.state !== 'WAITING' && idx < 45) {
      const { xy, mask } = makeFrame(0.65);
      segmenter.push(idx * stepMs, xy, mask, 640, 480);
      idx += 1;
    }
    expect(segmenter.state).toBe('WAITING');

    // Move ONLY the right hand while all 21 left-hand landmarks stay frozen
    for (let s = 0; s < 10; s += 1) {
      const rightX = 0.65 + (0.2 * s) / 9;
      const { xy, mask } = makeFrame(rightX);
      segmenter.push(idx * stepMs, xy, mask, 640, 480);
      idx += 1;
    }
    expect(segmenter.state).toBe('COLLECTING');

    let secondSeg = null;
    for (let s = 0; s < 15 && !secondSeg; s += 1) {
      const { xy, mask } = makeFrame(0.85);
      secondSeg = segmenter.push(idx * stepMs, xy, mask, 640, 480);
      idx += 1;
    }
    expect(secondSeg?.valid).toBe(true);
    expect(secondSeg?.reason).toBe('end_pause');
  });

  it('commits natural hand_exit signs when hand_exit_commit_ms is enabled and rejects body occlusion', () => {
    const stepMs = 1000 / 15;
    const makeFrame = (rightX: number | null, hasShoulders = true) => {
      const xy = new Float32Array(49 * 2);
      const mask = new Uint8Array(49);
      if (hasShoulders) {
        xy[43 * 2] = 0.35;
        xy[43 * 2 + 1] = 0.5;
        xy[44 * 2] = 0.6625;
        xy[44 * 2 + 1] = 0.5;
        mask[43] = 1;
        mask[44] = 1;
      }
      if (rightX !== null) {
        for (let i = 21; i < 42; i += 1) {
          xy[i * 2] = rightX;
          xy[i * 2 + 1] = 0.55;
          mask[i] = 1;
        }
      }
      return { xy, mask };
    };

    const seg = new AutomaticWordSegmenter({ tracking_gap_ms: 350, hand_exit_commit_ms: 350 });
    const emitted = [];
    for (let i = 0; i < 28; i += 1) {
      const rightX = i >= 3 && i < 17 ? 0.45 + 0.02 * (i - 3) : null;
      const { xy, mask } = makeFrame(rightX, true);
      const out = seg.push(i * stepMs, xy, mask, 640, 480);
      if (out) emitted.push(out);
    }
    expect(emitted).toHaveLength(1);
    expect(emitted[0].valid).toBe(true);
    expect(emitted[0].reason).toBe('hand_exit');
    expect(emitted[0].frames.length).toBeGreaterThanOrEqual(8);
    // Last frame in trimmed segment must have observed hand
    const lastMask = emitted[0].frames[emitted[0].frames.length - 1].mask;
    const rightObs = Array.from(lastMask.slice(21, 42)).reduce((a, b) => a + b, 0);
    expect(rightObs).toBeGreaterThanOrEqual(10);

    // Body/shoulder occlusion must still fail closed as tracking_lost
    const segOcc = new AutomaticWordSegmenter({ tracking_gap_ms: 350, hand_exit_commit_ms: 350 });
    const emittedOcc = [];
    for (let i = 0; i < 28; i += 1) {
      const active = i < 16;
      const { xy, mask } = makeFrame(active ? 0.45 + 0.02 * i : null, active);
      const out = segOcc.push(i * stepMs, xy, mask, 640, 480);
      if (out) emittedOcc.push(out);
    }
    expect(emittedOcc).toHaveLength(1);
    expect(emittedOcc[0].valid).toBe(false);
    expect(emittedOcc[0].reason).toBe('tracking_lost');
  });

  it('matches published manifest segmentation v2, tolerates 1-frame tremor spikes, and bypasses rearm on hand_exit', () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as {
      segmentation: typeof SEGMENTATION_V2_DEFAULTS;
    };
    expect(manifest.segmentation).toEqual(SEGMENTATION_V2_DEFAULTS);

    const stepMs = 1000 / 15;
    const makeFrame = (rightX: number | null) => {
      const xy = new Float32Array(49 * 2);
      const mask = new Uint8Array(49);
      xy[43 * 2] = 0.35;
      xy[43 * 2 + 1] = 0.5;
      xy[44 * 2] = 0.6625;
      xy[44 * 2 + 1] = 0.5;
      mask[43] = 1;
      mask[44] = 1;
      if (rightX !== null) {
        for (let i = 21; i < 42; i += 1) {
          xy[i * 2] = rightX;
          xy[i * 2 + 1] = 0.55;
          mask[i] = 1;
        }
      }
      return { xy, mask };
    };

    // 1. Tremor-tolerant end_pause (1-frame spike inside hysteresis band does not reset quietSince)
    const segPause = new AutomaticWordSegmenter(SEGMENTATION_V2_DEFAULTS);
    let t = 0;
    for (let i = 0; i < 10; i += 1) {
      const { xy, mask } = makeFrame(0.45 + 0.025 * i);
      segPause.push(t, xy, mask, 640, 480);
      t += stepMs;
    }
    expect(segPause.state).toBe('COLLECTING');

    const holdOffsets = [0, 0, 0, 0.006, 0, 0, 0, 0, 0];
    let emittedPause = null;
    let sawHoldingQuiet = false;
    for (const offset of holdOffsets) {
      const { xy, mask } = makeFrame(0.675 + offset);
      const out = segPause.push(t, xy, mask, 640, 480);
      if (segPause.isHoldingQuiet && segPause.quietProgress > 0) {
        sawHoldingQuiet = true;
      }
      t += stepMs;
      if (out) {
        emittedPause = out;
        break;
      }
    }
    expect(sawHoldingQuiet).toBe(true);
    expect(emittedPause?.valid).toBe(true);
    expect(emittedPause?.reason).toBe('end_pause');
    expect(
      (emittedPause?.emittedAtMs ?? 0) - (emittedPause?.motionEndTimestampMs ?? 0),
    ).toBeGreaterThanOrEqual(SEGMENTATION_V2_DEFAULTS.end_pause_ms);

    // 2. hand_exit records non-zero emittedAtMs - motionEndTimestampMs and bypasses WAIT_REARM
    const segExit = new AutomaticWordSegmenter(SEGMENTATION_V2_DEFAULTS);
    let emittedExit = null;
    for (let i = 0; i < 25; i += 1) {
      const rightX = i >= 3 && i < 17 ? 0.45 + ((0.3 * (i - 3)) / 13) : null;
      const { xy, mask } = makeFrame(rightX);
      const out = segExit.push(i * stepMs, xy, mask, 640, 480);
      if (out) {
        emittedExit = out;
        break;
      }
    }
    expect(emittedExit?.valid).toBe(true);
    expect(emittedExit?.reason).toBe('hand_exit');
    expect(
      (emittedExit?.emittedAtMs ?? 0) - (emittedExit?.motionEndTimestampMs ?? 0),
    ).toBeGreaterThanOrEqual(SEGMENTATION_V2_DEFAULTS.hand_exit_commit_ms ?? 250);
    expect(segExit.state).toBe('WAITING');

    // 3. Brief mid-sign hand dropout clears quietSince so reappearance does not fire premature end_pause
    const segGap = new AutomaticWordSegmenter(SEGMENTATION_V2_DEFAULTS);
    const seq: Array<number | null> = [
      null,
      null,
      ...Array.from({ length: 10 }, (_, k) => 0.45 + (0.25 * k) / 9),
      0.7,
      0.7,
      null,
      null,
      0.72,
      0.78,
      0.84,
      0.9,
      ...Array.from({ length: 8 }, () => 0.9),
    ];
    const gapEmitted = [];
    for (let i = 0; i < seq.length; i += 1) {
      const { xy, mask } = makeFrame(seq[i]);
      const out = segGap.push(i * stepMs, xy, mask, 640, 480);
      if (out) gapEmitted.push(out);
    }
    expect(gapEmitted).toHaveLength(1);
    expect(gapEmitted[0].valid).toBe(true);
    expect(gapEmitted[0].reason).toBe('end_pause');
    expect(gapEmitted[0].frames[gapEmitted[0].frames.length - 1].xy[21 * 2]).toBeCloseTo(0.9, 3);

    // 4. Stationary presence-triggered hand lift with no real motion is silently discarded back to WAITING
    const segIdle = new AutomaticWordSegmenter(SEGMENTATION_V2_DEFAULTS);
    const idleEmitted = [];
    for (let i = 0; i < 22; i += 1) {
      const { xy, mask } = makeFrame(i < 2 ? null : 0.5);
      const out = segIdle.push(i * stepMs, xy, mask, 640, 480);
      if (out) idleEmitted.push(out);
    }
    expect(idleEmitted).toHaveLength(0);
    expect(segIdle.state).toBe('WAITING');

    // 5. At 10 FPS (100ms/frame), hand_exit anchored to lastHandTimestampMs commits right at 300ms (not 400ms)
    const seg10 = new AutomaticWordSegmenter(SEGMENTATION_V2_DEFAULTS);
    const emitted10 = [];
    for (let i = 0; i < 18; i += 1) {
      const { xy, mask } = makeFrame(i < 10 ? 0.42 + 0.03 * i : null);
      const out = seg10.push(i * 100, xy, mask, 640, 480);
      if (out) emitted10.push(out);
    }
    expect(emitted10).toHaveLength(1);
    expect(emitted10[0].valid).toBe(true);
    expect(emitted10[0].reason).toBe('hand_exit');
    expect(emitted10[0].emittedAtMs - emitted10[0].motionEndTimestampMs).toBeCloseTo(300, 3);
    expect(seg10.state).toBe('WAITING');
  });
});
