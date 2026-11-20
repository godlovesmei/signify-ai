import { afterEach, describe, expect, it, vi } from 'vitest';

const extractorMock = vi.hoisted(() => ({
  createWordLandmarkExtractor: vi.fn(),
}));

vi.mock('./wordLandmarkExtractor', () => ({
  createWordLandmarkExtractor: extractorMock.createWordLandmarkExtractor,
}));

import { buildBrowserExtractorMetadata } from './extractorConfig';
import { createWordExtractorRuntime } from './wordExtractorRuntime';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('createWordExtractorRuntime', () => {
  it('uses the worker runtime when supported and transfers ImageBitmap frames', async () => {
    const metadata = buildBrowserExtractorMetadata('CPU');
    const posted: unknown[] = [];

    class FakeWorker {
      private listeners = new Map<string, Set<(event: Event) => void>>();
      terminate = vi.fn();

      addEventListener(type: string, listener: (event: Event) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
      }

      removeEventListener(type: string, listener: (event: Event) => void) {
        this.listeners.get(type)?.delete(listener);
      }

      postMessage(message: { type: string; id?: number; timestampMs?: number }) {
        posted.push(message);
        queueMicrotask(() => {
          const dispatch = (data: unknown) => {
            for (const listener of this.listeners.get('message') ?? []) {
              listener({ data } as MessageEvent);
            }
          };
          if (message.type === 'init') {
            dispatch({ type: 'ready', id: message.id, metadata });
          } else if (message.type === 'detect') {
            const landmarks = new Float32Array(98);
            landmarks[0] = 0.42;
            const mask = new Uint8Array(49);
            mask[0] = 1;
            dispatch({
              type: 'result',
              id: message.id,
              timestampMs: message.timestampMs,
              detectMs: 12.5,
              landmarksBuffer: landmarks.buffer,
              maskBuffer: mask.buffer,
            });
          } else if (message.type === 'reset') {
            dispatch({ type: 'reset-ok', id: message.id });
          }
        });
      }
    }

    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close: vi.fn() })));

    const runtime = await createWordExtractorRuntime({ delegate: 'CPU' });
    expect(runtime.kind).toBe('worker');
    expect(runtime.metadata).toEqual(metadata);

    const frame = await runtime.detectFrame({} as TexImageSource, 100);
    expect(frame.timestampMs).toBe(100);
    expect(frame.landmarks[0]).toBeCloseTo(0.42, 5);
    expect(frame.mask[0]).toBe(1);

    await runtime.reset();
    runtime.close();
    expect(posted.some((item) => (item as { type: string }).type === 'close')).toBe(true);
  });

  it('falls back to main-thread extraction when worker initialization fails', async () => {
    const inner = {
      delegate: 'CPU' as const,
      metadata: buildBrowserExtractorMetadata('CPU'),
      detectFrame: vi.fn(() => ({
        landmarks: new Float32Array(98),
        mask: new Uint8Array(49),
        timestampMs: 50,
        detectMs: 4,
      })),
      reset: vi.fn(async () => {}),
      close: vi.fn(),
    };
    extractorMock.createWordLandmarkExtractor.mockResolvedValue(inner);

    class BrokenWorker {
      addEventListener() {}
      removeEventListener() {}
      postMessage() {
        throw new Error('Worker blocked');
      }
      terminate() {}
    }

    vi.stubGlobal('Worker', BrokenWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', vi.fn());

    const runtime = await createWordExtractorRuntime({ delegate: 'CPU' });
    expect(runtime.kind).toBe('main');
    const result = await runtime.detectFrame({} as TexImageSource, 50);
    expect(result.timestampMs).toBe(50);
    await runtime.reset();
    runtime.close();
    expect(inner.reset).toHaveBeenCalledOnce();
    expect(inner.close).toHaveBeenCalledOnce();
  });
});
