import { describe, expect, it, vi } from "vitest";
import { readSequence } from "./sequence";

function packet(frames: [number, number][], bytes: number[]) {
  const header = new TextEncoder().encode(JSON.stringify({ frames, duration_ms: 900 }));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, header.length);
  return Uint8Array.from([...length, ...header, ...bytes]);
}

describe("private sequence stream", () => {
  it("delivers the first JPEG while a later frame is still in transit", async () => {
    const bytes = packet([[0, 4], [600, 5]], [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({ start(controller) { source = controller; } });
    const timeline = vi.fn(), frame = vi.fn();
    const reading = readSequence(stream, timeline, frame);
    source.enqueue(bytes.subarray(0, 2));
    source.enqueue(bytes.subarray(2, -3));
    await vi.waitFor(() => expect(frame).toHaveBeenCalledTimes(1));
    expect(timeline).toHaveBeenCalledWith({ frames: [[0, 4], [600, 5]], duration_ms: 900 });
    expect(frame.mock.calls[0][0]).toMatchObject({ type: "image/jpeg", size: 4 });
    source.enqueue(bytes.subarray(-3));
    source.close();
    await reading;
    expect(frame.mock.calls[1][0].size).toBe(5);
  });

  it("rejects a truncated JPEG before displaying it", async () => {
    const frame = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ start(source) {
      source.enqueue(packet([[0, 100]], [42]));
      source.close();
    } });
    await expect(readSequence(stream, vi.fn(), frame)).rejects.toThrow();
    expect(frame).not.toHaveBeenCalled();
  });
});
