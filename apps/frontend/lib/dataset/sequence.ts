export type SequenceTimeline = { frames: [number, number][]; duration_ms: number };

// The response starts with a uint32 (big endian) JSON length and a timeline of
// [timestamp in ms, JPEG length]. Only one JPEG is assembled at a time.
export async function readSequence(
  stream: ReadableStream<Uint8Array>,
  onTimeline: (timeline: SequenceTimeline) => void,
  onFrame: (frame: Blob) => void,
) {
  const reader = stream.getReader();
  let pending: Uint8Array = new Uint8Array();
  async function readBytes(length: number) {
    const result = new Uint8Array(length);
    let offset = 0;
    while (offset < length) {
      if (!pending.length) {
        const { value, done } = await reader.read();
        if (done) throw new Error("Incomplete frame sequence");
        pending = value;
      }
      const count = Math.min(pending.length, length - offset);
      result.set(pending.subarray(0, count), offset);
      pending = pending.subarray(count);
      offset += count;
    }
    return result;
  }

  try {
    const prefix = await readBytes(4);
    const headerSize = new DataView(prefix.buffer).getUint32(0);
    if (!headerSize || headerSize > 65536) throw new Error("Invalid sequence header");
    const timeline: SequenceTimeline = JSON.parse(new TextDecoder().decode(await readBytes(headerSize)));
    if (!Array.isArray(timeline?.frames) || !timeline.frames.length || timeline.frames.length > 300) {
      throw new Error("Invalid frame count");
    }
    let total = 0;
    let previous = -1;
    for (const [stamp, size] of timeline.frames) {
      if (!Number.isFinite(stamp) || stamp <= previous || !Number.isSafeInteger(size) || size < 4) {
        throw new Error("Invalid frame metadata");
      }
      previous = stamp;
      total += size;
    }
    if (timeline.frames[0][0] !== 0 || !Number.isFinite(timeline.duration_ms) ||
        timeline.duration_ms <= previous || total > 100 * 1024 * 1024) {
      throw new Error("Invalid sequence metadata");
    }
    onTimeline(timeline);
    for (const [, size] of timeline.frames) {
      onFrame(new Blob([await readBytes(size)], { type: "image/jpeg" }));
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
