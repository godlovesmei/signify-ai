import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  forVisionTasks: vi.fn(),
  handCreateFromOptions: vi.fn(),
  poseCreateFromOptions: vi.fn(),
  handInstances: [] as Array<{ detectForVideo: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }>,
  poseInstances: [] as Array<{ detectForVideo: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }>,
}));

vi.mock('@mediapipe/tasks-vision', () => ({
  FilesetResolver: {
    forVisionTasks: mockState.forVisionTasks,
  },
  HandLandmarker: {
    createFromOptions: mockState.handCreateFromOptions,
  },
  PoseLandmarker: {
    createFromOptions: mockState.poseCreateFromOptions,
  },
}));

import { MEDIAPIPE_ASSETS } from './extractorConfig';
import { createWordLandmarkExtractor } from './wordLandmarkExtractor';

function makeValidBuffer(byteLength: number, fillByte: number): ArrayBuffer {
  const bytes = new Uint8Array(byteLength);
  bytes.fill(fillByte);
  return bytes.buffer;
}

describe('createWordLandmarkExtractor', () => {
  const handBuffer = makeValidBuffer(MEDIAPIPE_ASSETS['hand_landmarker.task'].bytes, 0x11);
  const poseBuffer = makeValidBuffer(MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].bytes, 0x22);
  const expectedHandHash = createHash('sha256').update(Buffer.from(handBuffer)).digest('hex');
  const expectedPoseHash = createHash('sha256').update(Buffer.from(poseBuffer)).digest('hex');

  beforeEach(() => {
    vi.restoreAllMocks();
    mockState.forVisionTasks.mockReset().mockResolvedValue({ wasm: true });
    mockState.handInstances = [];
    mockState.poseInstances = [];

    mockState.handCreateFromOptions.mockReset().mockImplementation(async () => {
      const instance = {
        detectForVideo: vi.fn().mockReturnValue({ landmarks: [], handedness: [] }),
        close: vi.fn(),
      };
      mockState.handInstances.push(instance);
      return instance;
    });
    mockState.poseCreateFromOptions.mockReset().mockImplementation(async () => {
      const instance = {
        detectForVideo: vi.fn().mockReturnValue({ landmarks: [] }),
        close: vi.fn(),
      };
      mockState.poseInstances.push(instance);
      return instance;
    });

    vi.stubGlobal('crypto', {
      subtle: {
        digest: vi.fn(async (_alg: string, input: ArrayBuffer | ArrayBufferView) => {
          const view =
            input instanceof ArrayBuffer
              ? Buffer.from(input)
              : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
          if (view.byteLength === handBuffer.byteLength && view[0] === 0x11) {
            return Uint8Array.from(
              Buffer.from(MEDIAPIPE_ASSETS['hand_landmarker.task'].sha256, 'hex'),
            ).buffer;
          }
          if (view.byteLength === poseBuffer.byteLength && view[0] === 0x22) {
            return Uint8Array.from(
              Buffer.from(MEDIAPIPE_ASSETS['pose_landmarker_lite.task'].sha256, 'hex'),
            ).buffer;
          }
          const digest = createHash('sha256').update(view).digest();
          return Uint8Array.from(digest).buffer;
        }),
      },
    });
  });

  it('verifies asset checksums, enforces monotonic timestamps, and recreates on reset', async () => {
    expect(expectedHandHash).not.toBe('');
    expect(expectedPoseHash).not.toBe('');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          url.includes('hand_landmarker') ? handBuffer.slice(0) : poseBuffer.slice(0),
      })),
    );

    const extractor = await createWordLandmarkExtractor({
      delegate: 'CPU',
      useCacheStorage: false,
    });
    const source = {} as TexImageSource;

    const first = extractor.detectFrame(source, 0);
    expect(first.timestampMs).toBe(0);
    expect(first.landmarks).toHaveLength(98);
    expect(first.mask).toHaveLength(49);

    expect(() => extractor.detectFrame(source, 0)).toThrow(/strictly increase/i);
    expect(() => extractor.detectFrame(source, -1)).toThrow(/Invalid non-negative/);

    await extractor.reset();
    expect(mockState.handInstances[0].close).toHaveBeenCalledTimes(1);
    expect(mockState.poseInstances[0].close).toHaveBeenCalledTimes(1);
    expect(mockState.handInstances).toHaveLength(2);
    expect(mockState.poseInstances).toHaveLength(2);

    // Timestamp 0 works again after reset.
    expect(extractor.detectFrame(source, 0).timestampMs).toBe(0);

    extractor.close();
    expect(mockState.handInstances[1].close).toHaveBeenCalledTimes(1);
    expect(mockState.poseInstances[1].close).toHaveBeenCalledTimes(1);
    expect(() => extractor.detectFrame(source, 67)).toThrow(/closed/i);
  });

  it('fails closed when a downloaded .task asset fails checksum verification', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          url.includes('hand_landmarker')
            ? makeValidBuffer(MEDIAPIPE_ASSETS['hand_landmarker.task'].bytes, 0xff)
            : poseBuffer.slice(0),
      })),
    );

    await expect(
      createWordLandmarkExtractor({ delegate: 'CPU', useCacheStorage: false }),
    ).rejects.toThrow(/checksum mismatch/i);
    expect(mockState.handCreateFromOptions).not.toHaveBeenCalled();
  });

  it('auto-detects GPU when WebGL2 is available and falls back seamlessly to CPU on GPU init error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          url.includes('hand_landmarker') ? handBuffer.slice(0) : poseBuffer.slice(0),
      })),
    );
    const loseContext = vi.fn();
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext(type: string) {
          if (type === 'webgl2') {
            return {
              RENDERER: 0x1f01,
              getExtension: (name: string) =>
                name === 'WEBGL_lose_context' ? { loseContext } : null,
              getParameter: () => 'ANGLE (NVIDIA GeForce RTX 4050)',
            };
          }
          return null;
        }
      },
    );

    mockState.handCreateFromOptions.mockImplementation(
      async (_wasm: unknown, opts: { baseOptions: { delegate: string } }) => {
        if (opts.baseOptions.delegate === 'GPU') {
          throw new Error('WebGL delegate unavailable');
        }
        const instance = {
          detectForVideo: vi.fn().mockReturnValue({ landmarks: [], handedness: [] }),
          close: vi.fn(),
        };
        mockState.handInstances.push(instance);
        return instance;
      },
    );

    const extractor = await createWordLandmarkExtractor({
      delegate: 'auto',
      useCacheStorage: false,
    });
    expect(extractor.delegate).toBe('CPU');
    expect(extractor.metadata.delegate).toBe('CPU');
    expect(loseContext).toHaveBeenCalled();
    extractor.close();
  });

  it('rejects software WebGL renderers (SwiftShader/llvmpipe) in auto mode and selects CPU directly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          url.includes('hand_landmarker') ? handBuffer.slice(0) : poseBuffer.slice(0),
      })),
    );
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext(type: string) {
          if (type === 'webgl2') {
            return {
              RENDERER: 0x1f01,
              getExtension: (name: string) =>
                name === 'WEBGL_debug_renderer_info'
                  ? { UNMASKED_RENDERER_WEBGL: 0x9246 }
                  : { loseContext: vi.fn() },
              getParameter: () => 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))',
            };
          }
          return null;
        }
      },
    );

    const extractor = await createWordLandmarkExtractor({
      delegate: 'auto',
      useCacheStorage: false,
    });
    expect(extractor.delegate).toBe('CPU');
    expect(mockState.handCreateFromOptions).toHaveBeenCalledTimes(1);
    expect(mockState.handCreateFromOptions.mock.calls[0][1].baseOptions.delegate).toBe('CPU');
    extractor.close();
  });

  it('throttles PoseLandmarker every N frames while reusing cached pose landmarks and resets cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => ({
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          url.includes('hand_landmarker') ? handBuffer.slice(0) : poseBuffer.slice(0),
      })),
    );

    const poseLandmarks = Array.from({ length: 17 }, (_, idx) => ({
      x: 0.1 + idx * 0.01,
      y: 0.2,
      visibility: 0.95,
      presence: 0.95,
    }));
    mockState.poseCreateFromOptions.mockImplementation(async () => {
      const instance = {
        detectForVideo: vi.fn().mockReturnValue({ landmarks: [poseLandmarks] }),
        close: vi.fn(),
      };
      mockState.poseInstances.push(instance);
      return instance;
    });

    const extractor = await createWordLandmarkExtractor({
      delegate: 'CPU',
      poseStride: 2,
      useCacheStorage: false,
    });
    const source = {} as TexImageSource;

    const f0 = extractor.detectFrame(source, 0);
    const f1 = extractor.detectFrame(source, 67);
    const f2 = extractor.detectFrame(source, 134);
    const f3 = extractor.detectFrame(source, 201);

    expect(mockState.handInstances[0].detectForVideo).toHaveBeenCalledTimes(4);
    expect(mockState.poseInstances[0].detectForVideo).toHaveBeenCalledTimes(2);
    // Carried-forward shoulder landmarks remain observed on throttled frames
    expect(f0.mask[43]).toBe(1);
    expect(f1.mask[43]).toBe(1);
    expect(f1.landmarks[43 * 2]).toBeCloseTo(f0.landmarks[43 * 2], 5);
    expect(f2.mask[43]).toBe(1);
    expect(f3.mask[43]).toBe(1);

    await extractor.reset();
    extractor.detectFrame(source, 0);
    expect(mockState.poseInstances[1].detectForVideo).toHaveBeenCalledTimes(1);
    extractor.close();
  });
});
