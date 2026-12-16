import { afterEach, describe, expect, it, vi } from 'vitest';

const extractorMock = vi.hoisted(() => ({
  createWordLandmarkExtractor: vi.fn(),
}));

vi.mock('./wordLandmarkExtractor', () => ({
  createWordLandmarkExtractor: extractorMock.createWordLandmarkExtractor,
}));

import { buildBrowserExtractorMetadata, parseDelegatePreference } from './extractorConfig';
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

  it('downscales oversized worker inputs proportionally and falls back to CPU on runtime GPU detect error', async () => {
    const initDelegates: string[] = [];
    let detectCalls = 0;

    class FallbackWorker {
      private listeners = new Map<string, Set<(event: Event) => void>>();
      private currentDelegate: 'GPU' | 'CPU' = 'GPU';
      terminate = vi.fn();

      addEventListener(type: string, listener: (event: Event) => void) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type)!.add(listener);
      }

      removeEventListener(type: string, listener: (event: Event) => void) {
        this.listeners.get(type)?.delete(listener);
      }

      postMessage(message: { type: string; id?: number; delegate?: string; timestampMs?: number }) {
        queueMicrotask(() => {
          const dispatch = (data: unknown) => {
            for (const listener of this.listeners.get('message') ?? []) {
              listener({ data } as MessageEvent);
            }
          };
          if (message.type === 'init') {
            initDelegates.push(message.delegate ?? '');
            this.currentDelegate = message.delegate === 'CPU' ? 'CPU' : 'GPU';
            dispatch({
              type: 'ready',
              id: message.id,
              delegate: this.currentDelegate,
              poseStride: this.currentDelegate === 'CPU' ? 2 : 1,
              webglRenderer: 'ANGLE (NVIDIA GeForce RTX 4050)',
              fallbackReason: null,
              metadata: buildBrowserExtractorMetadata(this.currentDelegate),
            });
          } else if (message.type === 'detect') {
            detectCalls += 1;
            if (this.currentDelegate === 'GPU') {
              dispatch({ type: 'error', id: message.id, error: 'WebGL context lost' });
              return;
            }
            dispatch({
              type: 'result',
              id: message.id,
              timestampMs: message.timestampMs,
              detectMs: 18,
              poseStride: 2,
              landmarksBuffer: new Float32Array(98).buffer,
              maskBuffer: new Uint8Array(49).buffer,
            });
          }
        });
      }
    }

    const createBitmapMock = vi.fn(async () => ({ close: vi.fn() }));
    vi.stubGlobal('Worker', FallbackWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', createBitmapMock);

    const runtime = await createWordExtractorRuntime({ delegate: 'auto' });
    expect(runtime.delegate).toBe('GPU');

    const videoSource = { videoWidth: 640, videoHeight: 480 } as unknown as TexImageSource;
    const frame = await runtime.detectFrame(videoSource, 100);
    expect(frame.timestampMs).toBe(100);
    expect(frame.bitmapIpcMs).toBeGreaterThanOrEqual(0);
    expect(frame.poseStride).toBe(2);
    expect(runtime.delegate).toBe('CPU');
    expect(runtime.poseStride).toBe(2);
    expect(runtime.webglRenderer).toBe('ANGLE (NVIDIA GeForce RTX 4050)');
    expect(runtime.fallbackReason).toBe('gpu_runtime_failed');
    expect(initDelegates).toEqual(['auto', 'CPU']);
    expect(detectCalls).toBe(2);
    // First attempt on GPU resized 640x480 -> 400x300; CPU fallback resized 640x480 -> 320x240
    expect(createBitmapMock).toHaveBeenNthCalledWith(1, videoSource, {
      resizeWidth: 400,
      resizeHeight: 300,
      resizeQuality: 'medium',
    });
    expect(createBitmapMock).toHaveBeenNthCalledWith(2, videoSource, {
      resizeWidth: 320,
      resizeHeight: 240,
      resizeQuality: 'medium',
    });
    runtime.close();
  });

  it('adaptively downscales GPU worker bitmap resolution 400x300 -> 320x240 and locks at the 320x240 floor', async () => {
    class SlowGpuWorker {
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
        queueMicrotask(() => {
          const dispatch = (data: unknown) => {
            for (const listener of this.listeners.get('message') ?? []) {
              listener({ data } as MessageEvent);
            }
          };
          if (message.type === 'init') {
            dispatch({
              type: 'ready',
              id: message.id,
              delegate: 'GPU',
              poseStride: 1,
              webglRenderer: 'ANGLE (Intel UHD Graphics)',
              fallbackReason: null,
              metadata: buildBrowserExtractorMetadata('GPU'),
            });
          } else if (message.type === 'detect') {
            dispatch({
              type: 'result',
              id: message.id,
              timestampMs: message.timestampMs,
              detectMs: 55,
              poseStride: 2,
              landmarksBuffer: new Float32Array(98).buffer,
              maskBuffer: new Uint8Array(49).buffer,
            });
          }
        });
      }
    }

    const createBitmapMock = vi.fn(async () => ({ close: vi.fn() }));
    vi.stubGlobal('Worker', SlowGpuWorker);
    vi.stubGlobal('OffscreenCanvas', class {});
    vi.stubGlobal('createImageBitmap', createBitmapMock);

    const runtime = await createWordExtractorRuntime({ delegate: 'auto' });
    expect(runtime.delegate).toBe('GPU');
    expect(runtime.inputResolution).toBe('400×300');

    const videoSource = { videoWidth: 640, videoHeight: 480 } as unknown as TexImageSource;
    for (let i = 0; i < 12; i += 1) {
      await runtime.detectFrame(videoSource, i * 67);
    }
    expect(runtime.inputResolution).toBe('320×240');

    await runtime.detectFrame(videoSource, 12 * 67);
    expect(createBitmapMock).toHaveBeenLastCalledWith(videoSource, {
      resizeWidth: 320,
      resizeHeight: 240,
      resizeQuality: 'medium',
    });

    // Additional slow window must keep sharp 320x240 floor (never dropping to 256x192)
    for (let i = 13; i < 24; i += 1) {
      await runtime.detectFrame(videoSource, i * 67);
    }
    expect(runtime.inputResolution).toBe('320×240');

    const finalFrame = await runtime.detectFrame(videoSource, 24 * 67);
    expect(finalFrame.inputResolution).toBe('320×240');
    expect(createBitmapMock).toHaveBeenLastCalledWith(videoSource, {
      resizeWidth: 320,
      resizeHeight: 240,
      resizeQuality: 'medium',
    });
    runtime.close();
  });

  it('strictly allowlists delegate preference query strings', () => {
    expect(parseDelegatePreference('cpu')).toBe('CPU');
    expect(parseDelegatePreference(' CPU ')).toBe('CPU');
    expect(parseDelegatePreference('gpu')).toBe('GPU');
    expect(parseDelegatePreference('GPU')).toBe('GPU');
    expect(parseDelegatePreference('auto')).toBe('auto');
    expect(parseDelegatePreference(null)).toBe('auto');
    expect(parseDelegatePreference(undefined)).toBe('auto');
    expect(parseDelegatePreference('webgl<script>')).toBe('auto');
  });
});
