export interface BufferedLandmarkFrame {
  readonly timestampMs: number;
  readonly landmarks: Float32Array;
  readonly mask: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/**
 * Fixed-capacity circular buffer for recent extracted landmark frames.
 * Overwrites oldest entries so long sessions never accumulate unbounded memory.
 */
export class WordFrameRingBuffer {
  private readonly slots: Array<BufferedLandmarkFrame | undefined>;
  private head = 0;
  private count = 0;
  private overwrites = 0;

  constructor(public readonly capacity: number = 150) {
    if (!Number.isInteger(capacity) || capacity < 2) {
      throw new Error('Ring buffer capacity must be an integer >= 2.');
    }
    this.slots = new Array(capacity);
  }

  get size(): number {
    return this.count;
  }

  get overwrittenCount(): number {
    return this.overwrites;
  }

  push(frame: BufferedLandmarkFrame): void {
    const copy: BufferedLandmarkFrame = {
      timestampMs: frame.timestampMs,
      landmarks: new Float32Array(frame.landmarks),
      mask: new Uint8Array(frame.mask),
      width: frame.width,
      height: frame.height,
    };
    const writeIndex = (this.head + this.count) % this.capacity;
    if (this.count === this.capacity) {
      this.slots[this.head] = copy;
      this.head = (this.head + 1) % this.capacity;
      this.overwrites += 1;
    } else {
      this.slots[writeIndex] = copy;
      this.count += 1;
    }
  }

  latest(): BufferedLandmarkFrame | null {
    if (this.count === 0) {
      return null;
    }
    const index = (this.head + this.count - 1) % this.capacity;
    return this.slots[index] ?? null;
  }

  toArray(): BufferedLandmarkFrame[] {
    const result: BufferedLandmarkFrame[] = new Array(this.count);
    for (let i = 0; i < this.count; i += 1) {
      const slot = this.slots[(this.head + i) % this.capacity];
      if (slot) {
        result[i] = slot;
      }
    }
    return result;
  }

  clear(): void {
    this.slots.fill(undefined);
    this.head = 0;
    this.count = 0;
    this.overwrites = 0;
  }
}
