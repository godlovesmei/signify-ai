import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { AutomaticWordSegmenter, SEGMENTATION_DEFAULTS, mergeSegmentationConfig } from './wordSegmenter';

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
});
