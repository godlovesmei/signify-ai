import { WORD_FEATURE_CONTRACT } from './extractorConfig';
import { formatXy49Landmarks, formatXy49Mask } from './landmarkMapping';
import type { SegmentationConfig, WordPredictRequest } from './wordApi';

export const SEGMENTATION_DEFAULTS: SegmentationConfig = {
  version: 'motion-endpoint.v1',
  status: 'prototype_not_stream_validated',
  prebuffer_ms: 200,
  start_frames: 2,
  start_velocity: 0.6,
  stop_velocity: 0.25,
  end_pause_ms: 400,
  rearm_ms: 200,
  minimum_segment_ms: 500,
  maximum_segment_ms: 7000,
  tracking_gap_ms: 200,
  interaction: 'one word at a time with a short neutral pause; no per-word button',
};

export const SEGMENTATION_V2_DEFAULTS: SegmentationConfig = {
  version: 'motion-endpoint.v2',
  status: 'webcam_replay_calibrated',
  prebuffer_ms: 200,
  start_frames: 2,
  start_velocity: 0.6,
  stop_velocity: 0.28,
  resume_velocity: 0.4,
  velocity_ema_alpha: 0.6,
  quiet_spike_grace: 1,
  end_pause_ms: 320,
  rearm_ms: 150,
  minimum_segment_ms: 600,
  maximum_segment_ms: 7000,
  tracking_gap_ms: 350,
  hand_exit_commit_ms: 300,
  hand_exit_anchor_last_hand: true,
  bypass_rearm_on_hand_exit: true,
  min_peak_velocity: 0.45,
  min_active_frames: 2,
  interaction: 'one word at a time with a short neutral pause; no per-word button',
};

export type SegmenterState = 'WAITING' | 'COLLECTING' | 'WAIT_REARM';
export type SegmentEndReason = 'end_pause' | 'hand_exit' | 'tracking_lost' | 'maximum_duration';

export interface WordFrame {
  readonly timestampMs: number;
  readonly xy: Float64Array;
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface PredictRequestContract {
  modelVersion: string;
  extractorId: string;
  featureVersion?: string;
  maxFrames?: number;
}

const POINT_COUNT = WORD_FEATURE_CONTRACT.pointCount;
const HAND_POINTS = WORD_FEATURE_CONTRACT.handLandmarkCount;
const MIN_HAND_POINTS = 10;
const MIN_SHOULDER_PIXELS = 5;
const LEFT_SHOULDER_INDEX = 43;
const RIGHT_SHOULDER_INDEX = 44;

function finitePositiveNumber(value: unknown, fallback: number, allowZero = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return allowZero ? (value >= 0 ? value : fallback) : value > 0 ? value : fallback;
}

export function mergeSegmentationConfig(
  override?: Partial<SegmentationConfig> | null,
): SegmentationConfig {
  if (!override) {
    return { ...SEGMENTATION_DEFAULTS };
  }
  const merged: SegmentationConfig = {
    version: typeof override.version === 'string' && override.version ? override.version : SEGMENTATION_DEFAULTS.version,
    status: typeof override.status === 'string' && override.status ? override.status : SEGMENTATION_DEFAULTS.status,
    prebuffer_ms: finitePositiveNumber(override.prebuffer_ms, SEGMENTATION_DEFAULTS.prebuffer_ms, true),
    start_frames: Math.max(1, Math.trunc(finitePositiveNumber(override.start_frames, SEGMENTATION_DEFAULTS.start_frames))),
    start_velocity: finitePositiveNumber(override.start_velocity, SEGMENTATION_DEFAULTS.start_velocity, true),
    stop_velocity: finitePositiveNumber(override.stop_velocity, SEGMENTATION_DEFAULTS.stop_velocity, true),
    end_pause_ms: finitePositiveNumber(override.end_pause_ms, SEGMENTATION_DEFAULTS.end_pause_ms, true),
    rearm_ms: finitePositiveNumber(override.rearm_ms, SEGMENTATION_DEFAULTS.rearm_ms, true),
    minimum_segment_ms: finitePositiveNumber(override.minimum_segment_ms, SEGMENTATION_DEFAULTS.minimum_segment_ms),
    maximum_segment_ms: finitePositiveNumber(override.maximum_segment_ms, SEGMENTATION_DEFAULTS.maximum_segment_ms),
    tracking_gap_ms: finitePositiveNumber(override.tracking_gap_ms, SEGMENTATION_DEFAULTS.tracking_gap_ms, true),
    interaction:
      typeof override.interaction === 'string' && override.interaction
        ? override.interaction
        : SEGMENTATION_DEFAULTS.interaction,
  };
  if (
    typeof override.hand_exit_commit_ms === 'number' &&
    Number.isFinite(override.hand_exit_commit_ms) &&
    override.hand_exit_commit_ms > 0
  ) {
    merged.hand_exit_commit_ms = override.hand_exit_commit_ms;
  }
  if (
    typeof override.resume_velocity === 'number' &&
    Number.isFinite(override.resume_velocity) &&
    override.resume_velocity >= merged.stop_velocity
  ) {
    merged.resume_velocity = override.resume_velocity;
  }
  if (
    typeof override.velocity_ema_alpha === 'number' &&
    Number.isFinite(override.velocity_ema_alpha) &&
    override.velocity_ema_alpha > 0 &&
    override.velocity_ema_alpha <= 1
  ) {
    merged.velocity_ema_alpha = override.velocity_ema_alpha;
  }
  if (
    typeof override.quiet_spike_grace === 'number' &&
    Number.isFinite(override.quiet_spike_grace) &&
    override.quiet_spike_grace >= 0
  ) {
    merged.quiet_spike_grace = Math.trunc(override.quiet_spike_grace);
  }
  if (typeof override.hand_exit_anchor_last_hand === 'boolean') {
    merged.hand_exit_anchor_last_hand = override.hand_exit_anchor_last_hand;
  }
  if (typeof override.bypass_rearm_on_hand_exit === 'boolean') {
    merged.bypass_rearm_on_hand_exit = override.bypass_rearm_on_hand_exit;
  }
  if (
    typeof override.min_peak_velocity === 'number' &&
    Number.isFinite(override.min_peak_velocity) &&
    override.min_peak_velocity >= 0
  ) {
    merged.min_peak_velocity = override.min_peak_velocity;
  }
  if (
    typeof override.min_active_frames === 'number' &&
    Number.isFinite(override.min_active_frames) &&
    override.min_active_frames >= 0
  ) {
    merged.min_active_frames = Math.trunc(override.min_active_frames);
  }
  return merged;
}

function toFlatXy(input: Float32Array | Float64Array | ReadonlyArray<ReadonlyArray<number>>): Float64Array {
  const out = new Float64Array(POINT_COUNT * 2);
  if (input instanceof Float32Array || input instanceof Float64Array) {
    if (input.length !== POINT_COUNT * 2) {
      throw new Error('Invalid stream frame.');
    }
    for (let i = 0; i < out.length; i += 1) {
      const value = input[i];
      if (!Number.isFinite(value)) {
        throw new Error('Invalid stream frame.');
      }
      out[i] = value;
    }
    return out;
  }

  if (input.length !== POINT_COUNT) {
    throw new Error('Invalid stream frame.');
  }
  for (let i = 0; i < POINT_COUNT; i += 1) {
    const pair = input[i];
    if (!pair || pair.length !== 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1])) {
      throw new Error('Invalid stream frame.');
    }
    out[i * 2] = pair[0];
    out[i * 2 + 1] = pair[1];
  }
  return out;
}

function toMaskArray(input: Uint8Array | ReadonlyArray<number>): Uint8Array {
  if (input.length !== POINT_COUNT) {
    throw new Error('Invalid stream frame.');
  }
  const out = new Uint8Array(POINT_COUNT);
  for (let i = 0; i < POINT_COUNT; i += 1) {
    const value = input[i];
    if (value !== 0 && value !== 1) {
      throw new Error('Invalid stream frame.');
    }
    out[i] = value;
  }
  return out;
}

export function observeHandAndShoulders(mask: Uint8Array | ReadonlyArray<number>): {
  hasHands: boolean;
  hasShoulders: boolean;
} {
  let left = 0;
  let right = 0;
  for (let i = 0; i < HAND_POINTS; i += 1) {
    left += mask[i] ?? 0;
    right += mask[HAND_POINTS + i] ?? 0;
  }
  return {
    hasHands: Math.max(left, right) >= MIN_HAND_POINTS,
    hasShoulders: mask[LEFT_SHOULDER_INDEX] === 1 && mask[RIGHT_SHOULDER_INDEX] === 1,
  };
}

function observedHand(mask: Uint8Array): boolean {
  return observeHandAndShoulders(mask).hasHands;
}

function computeBodyHands(frame: WordFrame): Float64Array | null {
  if (!frame.mask[LEFT_SHOULDER_INDEX] || !frame.mask[RIGHT_SHOULDER_INDEX]) {
    return null;
  }
  const lx = frame.xy[LEFT_SHOULDER_INDEX * 2] * frame.width;
  const ly = frame.xy[LEFT_SHOULDER_INDEX * 2 + 1] * frame.height;
  const rx = frame.xy[RIGHT_SHOULDER_INDEX * 2] * frame.width;
  const ry = frame.xy[RIGHT_SHOULDER_INDEX * 2 + 1] * frame.height;
  const scale = Math.hypot(lx - rx, ly - ry);
  if (scale < MIN_SHOULDER_PIXELS) {
    return null;
  }
  const cx = (lx + rx) / 2;
  const cy = (ly + ry) / 2;
  const coords = new Float64Array(WORD_FEATURE_CONTRACT.poseOffset * 2);
  for (let i = 0; i < WORD_FEATURE_CONTRACT.poseOffset; i += 1) {
    coords[i * 2] = (frame.xy[i * 2] * frame.width - cx) / scale;
    coords[i * 2 + 1] = (frame.xy[i * 2 + 1] * frame.height - cy) / scale;
  }
  return coords;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeHandVelocity(
  current: WordFrame,
  currentBody: Float64Array | null,
  previous: WordFrame | null,
  previousHand: boolean,
): number {
  if (!previous || !previousHand || currentBody === null) {
    return 0;
  }
  const before = computeBodyHands(previous);
  if (before === null) {
    return 0;
  }
  const dtSeconds = (current.timestampMs - previous.timestampMs) / 1000;
  if (dtSeconds <= 0) {
    return 0;
  }
  let bestVelocity = 0;
  for (let handSlot = 0; handSlot < 2; handSlot += 1) {
    const start = handSlot * HAND_POINTS;
    const end = start + HAND_POINTS;
    const distances: number[] = [];
    for (let i = start; i < end; i += 1) {
      if (current.mask[i] && previous.mask[i]) {
        const dx = currentBody[i * 2] - before[i * 2];
        const dy = currentBody[i * 2 + 1] - before[i * 2 + 1];
        distances.push(Math.hypot(dx, dy));
      }
    }
    if (distances.length >= MIN_HAND_POINTS) {
      const vel = median(distances) / dtSeconds;
      if (vel > bestVelocity) {
        bestVelocity = vel;
      }
    }
  }
  return bestVelocity;
}

export class WordSegment {
  public readonly startedAtMs: number;
  public readonly emittedAtMs: number;
  public readonly motionEndTimestampMs: number;

  constructor(
    public readonly frames: ReadonlyArray<WordFrame>,
    public readonly reason: SegmentEndReason,
    public readonly valid: boolean,
    public readonly attemptId: string,
    motionEndTimestampMs?: number,
    emittedAtMs?: number,
  ) {
    const firstTs = frames[0]?.timestampMs ?? 0;
    const lastTs = frames[frames.length - 1]?.timestampMs ?? firstTs;
    this.startedAtMs = firstTs;
    this.emittedAtMs = emittedAtMs ?? lastTs;
    this.motionEndTimestampMs = motionEndTimestampMs ?? lastTs;
  }

  buildPredictRequest(contract: PredictRequestContract): WordPredictRequest {
    const maxFrames = contract.maxFrames ?? 150;
    if (this.frames.length < 2 || this.frames.length > maxFrames) {
      throw new Error(`Segment frame count (${this.frames.length}) violates contract [2..${maxFrames}].`);
    }
    if (!/^[0-9a-f]{64}$/.test(contract.extractorId)) {
      throw new Error('Invalid extractor_id format.');
    }

    const first = this.frames[0];
    const timestampsMs: number[] = new Array(this.frames.length);
    const landmarks: [number, number][][] = new Array(this.frames.length);
    const mask: (0 | 1)[][] = new Array(this.frames.length);
    const float32Scratch = new Float32Array(POINT_COUNT * 2);

    for (let i = 0; i < this.frames.length; i += 1) {
      const frame = this.frames[i];
      timestampsMs[i] = frame.timestampMs - first.timestampMs;
      float32Scratch.set(frame.xy);
      landmarks[i] = formatXy49Landmarks(float32Scratch);
      mask[i] = formatXy49Mask(frame.mask);
    }

    return {
      attempt_id: this.attemptId,
      model_version: contract.modelVersion,
      feature_version: contract.featureVersion ?? WORD_FEATURE_CONTRACT.featureVersion,
      extractor_id: contract.extractorId,
      final: true,
      orientation: 'unmirrored',
      width: first.width,
      height: first.height,
      timestamps_ms: timestampsMs,
      landmarks,
      mask,
    };
  }
}

/**
 * TypeScript port of apps/backend/app/words/segmentation.py.
 * Create one instance per camera stream; no classifier label is used to deduplicate events.
 */
export class AutomaticWordSegmenter {
  private readonly config: SegmentationConfig;
  private currentState: SegmenterState = 'WAITING';
  private previous: WordFrame | null = null;
  private prebuffer: WordFrame[] = [];
  private activeFrames: WordFrame[] = [];
  private startCount = 0;
  private presenceCount = 0;
  private quietSince: number | null = null;
  private lostSince: number | null = null;
  private rearmSince: number | null = null;
  private dimensions: [number, number] | null = null;
  private emaVelocity: number | null = null;
  private quietSpikes = 0;
  private lastHandTimestampMs: number | null = null;
  private activeMotionFrames = 0;
  private peakRawVelocity = 0;
  private currentRawVelocity = 0;
  private currentVelocity = 0;
  private lastTimestampMs: number | null = null;
  private lastHandPresent = false;
  private lastBodyPresent = false;

  constructor(config?: Partial<SegmentationConfig> | null) {
    this.config = mergeSegmentationConfig(config);
  }

  get state(): SegmenterState {
    return this.currentState;
  }

  get frames(): ReadonlyArray<WordFrame> {
    return this.activeFrames;
  }

  get lastVelocity(): number {
    return this.currentVelocity;
  }

  get lastRawVelocity(): number {
    return this.currentRawVelocity;
  }

  get quietElapsedMs(): number {
    if (this.currentState !== 'COLLECTING' || this.quietSince === null || this.lastTimestampMs === null) {
      return 0;
    }
    return Math.max(0, this.lastTimestampMs - this.quietSince);
  }

  get quietProgress(): number {
    if (this.currentState !== 'COLLECTING') return 0;
    const endPauseMs = this.config.end_pause_ms;
    const pausePct =
      this.quietSince !== null && endPauseMs > 0
        ? Math.min(1, this.quietElapsedMs / endPauseMs)
        : 0;
    const handExitMs = this.config.hand_exit_commit_ms ?? 0;
    const exitAnchor =
      this.config.hand_exit_anchor_last_hand && this.lastHandTimestampMs !== null
        ? this.lastHandTimestampMs
        : this.lostSince;
    const exitPct =
      this.lostSince !== null &&
      exitAnchor !== null &&
      handExitMs > 0 &&
      !this.lastHandPresent &&
      this.lastBodyPresent &&
      this.lastTimestampMs !== null
        ? Math.min(1, Math.max(0, this.lastTimestampMs - exitAnchor) / handExitMs)
        : 0;
    return Math.max(pausePct, exitPct);
  }

  get isHoldingQuiet(): boolean {
    if (this.currentState !== 'COLLECTING') return false;
    if (this.quietSince !== null) return true;
    const handExitMs = this.config.hand_exit_commit_ms ?? 0;
    return this.lostSince !== null && handExitMs > 0 && !this.lastHandPresent && this.lastBodyPresent;
  }

  getConfig(): SegmentationConfig {
    return { ...this.config };
  }

  reset(): void {
    this.currentState = 'WAITING';
    this.previous = null;
    this.prebuffer = [];
    this.activeFrames = [];
    this.startCount = 0;
    this.presenceCount = 0;
    this.quietSince = null;
    this.lostSince = null;
    this.rearmSince = null;
    this.dimensions = null;
    this.emaVelocity = null;
    this.quietSpikes = 0;
    this.lastHandTimestampMs = null;
    this.activeMotionFrames = 0;
    this.peakRawVelocity = 0;
    this.currentRawVelocity = 0;
    this.currentVelocity = 0;
    this.lastTimestampMs = null;
    this.lastHandPresent = false;
    this.lastBodyPresent = false;
  }

  private hasSufficientMotion(): boolean {
    const minActive =
      typeof this.config.min_active_frames === 'number' && Number.isFinite(this.config.min_active_frames)
        ? Math.max(0, Math.trunc(this.config.min_active_frames))
        : 0;
    const minPeak =
      typeof this.config.min_peak_velocity === 'number' && Number.isFinite(this.config.min_peak_velocity)
        ? this.config.min_peak_velocity
        : 0;
    if (minActive > 0 && this.activeMotionFrames < minActive) {
      return false;
    }
    if (minPeak > 0 && this.peakRawVelocity < minPeak) {
      return false;
    }
    return true;
  }

  private discardToWaiting(): null {
    this.activeFrames = [];
    this.currentState = 'WAITING';
    this.rearmSince = null;
    this.quietSince = null;
    this.lostSince = null;
    this.lastHandTimestampMs = null;
    this.startCount = 0;
    this.presenceCount = 0;
    this.quietSpikes = 0;
    this.activeMotionFrames = 0;
    this.peakRawVelocity = 0;
    return null;
  }

  private trimForHandExit(): WordFrame[] | null {
    let firstHand = -1;
    let lastHand = -1;
    for (let i = 0; i < this.activeFrames.length; i += 1) {
      if (observedHand(this.activeFrames[i].mask)) {
        if (firstHand === -1) firstHand = i;
        lastHand = i;
      }
    }
    if (firstHand === -1) return null;
    const trimmed = this.activeFrames.slice(firstHand, lastHand + 1);
    if (trimmed.length < 8) return null;
    const spanMs = trimmed[trimmed.length - 1].timestampMs - trimmed[0].timestampMs;
    if (spanMs < this.config.minimum_segment_ms) return null;
    let handCount = 0;
    let shoulderCount = 0;
    for (const frame of trimmed) {
      if (observedHand(frame.mask)) handCount += 1;
      if (frame.mask[LEFT_SHOULDER_INDEX] && frame.mask[RIGHT_SHOULDER_INDEX]) shoulderCount += 1;
    }
    if (handCount / trimmed.length < 0.7 || shoulderCount / trimmed.length < 0.8) {
      return null;
    }
    return trimmed;
  }

  private finish(
    reason: SegmentEndReason,
    valid: boolean,
    frames?: WordFrame[],
    motionEndOverride?: number,
    emittedAtOverride?: number,
  ): WordSegment {
    const chosen = frames ? [...frames] : [...this.activeFrames];
    const lastFrameTs = chosen[chosen.length - 1]?.timestampMs;
    const motionEndTs = motionEndOverride ?? this.quietSince ?? lastFrameTs;
    const emittedAtTs = emittedAtOverride ?? lastFrameTs;
    const result = new WordSegment(
      chosen,
      reason,
      valid,
      crypto.randomUUID(),
      motionEndTs,
      emittedAtTs,
    );
    this.activeFrames = [];
    const bypassRearm = Boolean(this.config.bypass_rearm_on_hand_exit) && reason === 'hand_exit';
    this.currentState = bypassRearm ? 'WAITING' : 'WAIT_REARM';
    this.rearmSince = null;
    this.quietSince = null;
    this.lostSince = null;
    this.lastHandTimestampMs = null;
    this.startCount = 0;
    this.presenceCount = 0;
    this.quietSpikes = 0;
    this.activeMotionFrames = 0;
    this.peakRawVelocity = 0;
    return result;
  }

  push(
    timestampMs: number,
    landmarks: Float32Array | Float64Array | ReadonlyArray<ReadonlyArray<number>>,
    mask: Uint8Array | ReadonlyArray<number>,
    width: number,
    height: number,
  ): WordSegment | null {
    if (
      !Number.isFinite(timestampMs) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 16 ||
      width > 8192 ||
      height < 16 ||
      height > 8192
    ) {
      throw new Error('Invalid stream frame.');
    }
    const xy = toFlatXy(landmarks);
    const observed = toMaskArray(mask);

    if (this.previous && timestampMs <= this.previous.timestampMs) {
      throw new Error('Stream timestamps must strictly increase.');
    }
    if (this.dimensions && (this.dimensions[0] !== width || this.dimensions[1] !== height)) {
      throw new Error('Reset the stream after changing camera dimensions.');
    }
    this.dimensions = [width, height];

    const frame: WordFrame = { timestampMs, xy, mask: observed, width, height };
    const hand = observedHand(observed);
    const previous = this.previous;
    const previousHand = previous !== null && observedHand(previous.mask);
    const currentBody = computeBodyHands(frame);
    const rawVelocity = hand ? computeHandVelocity(frame, currentBody, previous, previousHand) : 0;
    const alpha =
      typeof this.config.velocity_ema_alpha === 'number' &&
      Number.isFinite(this.config.velocity_ema_alpha) &&
      this.config.velocity_ema_alpha > 0 &&
      this.config.velocity_ema_alpha <= 1
        ? this.config.velocity_ema_alpha
        : 1;
    if (!hand || currentBody === null) {
      this.emaVelocity = 0;
    } else if (this.emaVelocity === null || alpha >= 1) {
      this.emaVelocity = rawVelocity;
    } else {
      this.emaVelocity = alpha * rawVelocity + (1 - alpha) * this.emaVelocity;
    }
    const velocity = this.emaVelocity;
    this.currentRawVelocity = rawVelocity;
    this.currentVelocity = velocity;
    this.lastTimestampMs = timestampMs;
    this.lastHandPresent = hand;
    this.lastBodyPresent = currentBody !== null;

    this.previous = frame;
    this.prebuffer.push(frame);
    while (
      this.prebuffer.length > 0 &&
      timestampMs - this.prebuffer[0].timestampMs > this.config.prebuffer_ms
    ) {
      this.prebuffer.shift();
    }

    if (this.currentState === 'WAIT_REARM') {
      if (velocity <= this.config.stop_velocity) {
        this.rearmSince ??= timestampMs;
        if (timestampMs - this.rearmSince >= this.config.rearm_ms) {
          this.currentState = 'WAITING';
        }
      } else {
        this.rearmSince = null;
      }
      return null;
    }

    if (this.currentState === 'WAITING') {
      const appeared = hand && !previousHand;
      if (appeared) {
        this.presenceCount = 1;
      } else if (hand && this.presenceCount > 0) {
        this.presenceCount += 1;
      } else if (!hand) {
        this.presenceCount = 0;
      }
      this.startCount = hand && rawVelocity >= this.config.start_velocity ? this.startCount + 1 : 0;
      if (
        currentBody !== null &&
        Math.max(this.startCount, this.presenceCount) >= this.config.start_frames
      ) {
        this.currentState = 'COLLECTING';
        this.activeFrames = [...this.prebuffer];
        this.startCount = 0;
        this.presenceCount = 0;
        this.quietSince = null;
        this.lostSince = null;
        this.quietSpikes = 0;
        this.lastHandTimestampMs = hand ? timestampMs : null;
        this.activeMotionFrames = rawVelocity > this.config.stop_velocity ? 1 : 0;
        this.peakRawVelocity = rawVelocity;
      }
      return null;
    }

    this.activeFrames.push(frame);
    const age = timestampMs - this.activeFrames[0].timestampMs;
    if (!hand || currentBody === null) {
      this.quietSince = null;
      this.quietSpikes = 0;
      this.lostSince ??= timestampMs;
      const handExitMs = this.config.hand_exit_commit_ms;
      if (
        typeof handExitMs === 'number' &&
        handExitMs > 0 &&
        !hand &&
        currentBody !== null
      ) {
        const anchorTs =
          this.config.hand_exit_anchor_last_hand && this.lastHandTimestampMs !== null
            ? this.lastHandTimestampMs
            : this.lostSince;
        if (timestampMs - anchorTs >= handExitMs) {
          const trimmed = this.trimForHandExit();
          if (trimmed !== null && this.hasSufficientMotion()) {
            return this.finish(
              'hand_exit',
              true,
              trimmed,
              trimmed[trimmed.length - 1].timestampMs,
              timestampMs,
            );
          }
          if (!this.hasSufficientMotion()) {
            return this.discardToWaiting();
          }
          return this.finish('tracking_lost', false, undefined, undefined, timestampMs);
        }
        return null;
      }
      if (timestampMs - this.lostSince > this.config.tracking_gap_ms) {
        return this.finish('tracking_lost', false, undefined, undefined, timestampMs);
      }
      return null;
    }
    this.lostSince = null;
    this.lastHandTimestampMs = timestampMs;
    if (previousHand) {
      if (rawVelocity > this.peakRawVelocity) {
        this.peakRawVelocity = rawVelocity;
      }
      if (rawVelocity > this.config.stop_velocity) {
        this.activeMotionFrames += 1;
      }
    }

    if (age >= this.config.maximum_segment_ms) {
      return this.finish('maximum_duration', false, undefined, undefined, timestampMs);
    }
    if (!previousHand) {
      this.quietSince = null;
      this.quietSpikes = 0;
      return null;
    }

    const stopVel = this.config.stop_velocity;
    const resumeVel =
      typeof this.config.resume_velocity === 'number' &&
      Number.isFinite(this.config.resume_velocity) &&
      this.config.resume_velocity >= stopVel
        ? this.config.resume_velocity
        : stopVel;
    const maxSpikes =
      typeof this.config.quiet_spike_grace === 'number' &&
      Number.isFinite(this.config.quiet_spike_grace) &&
      this.config.quiet_spike_grace >= 0
        ? Math.trunc(this.config.quiet_spike_grace)
        : 0;

    if (this.quietSince === null) {
      if (velocity <= stopVel) {
        this.quietSince = timestampMs;
        this.quietSpikes = 0;
      }
    } else if (velocity <= stopVel) {
      this.quietSpikes = 0;
    } else if (velocity <= resumeVel && this.quietSpikes < maxSpikes) {
      this.quietSpikes += 1;
    } else {
      this.quietSince = null;
      this.quietSpikes = 0;
    }

    if (
      age >= this.config.minimum_segment_ms &&
      this.quietSince !== null &&
      timestampMs - this.quietSince >= this.config.end_pause_ms
    ) {
      if (!this.hasSufficientMotion()) {
        return this.discardToWaiting();
      }
      return this.finish('end_pause', true, undefined, undefined, timestampMs);
    }
    return null;
  }
}
