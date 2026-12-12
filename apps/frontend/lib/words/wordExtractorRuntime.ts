import type { ImageSource } from '@mediapipe/tasks-vision';

import {
  EXTRACTOR_DEFAULTS_BY_DELEGATE,
  buildBrowserExtractorMetadata,
  computeAspectPreservingSize,
  type ExtractorDelegate,
  type ExtractorDelegatePreference,
} from './extractorConfig';
import {
  createWordLandmarkExtractor,
  type WordLandmarkExtractor,
  type WordLandmarkExtractorOptions,
  type WordLandmarkFrameResult,
} from './wordLandmarkExtractor';
import type { WordExtractorDriver } from './wordStreamController';
import type {
  WordExtractorWorkerRequest,
  WordExtractorWorkerResponse,
} from './wordWorkerMessages';

export interface WordExtractorRuntime extends WordExtractorDriver {
  readonly kind: 'worker' | 'main';
  readonly delegate: ExtractorDelegate;
  readonly poseStride: number;
  readonly metadata: ReturnType<typeof buildBrowserExtractorMetadata>;
  reset(): Promise<void>;
  close(): void;
}

function getImageSourceDimensions(source: ImageSource): { width: number; height: number } | null {
  if (!source || typeof source !== 'object') {
    return null;
  }
  const anySource = source as {
    videoWidth?: number;
    videoHeight?: number;
    naturalWidth?: number;
    naturalHeight?: number;
    displayWidth?: number;
    displayHeight?: number;
    width?: number;
    height?: number;
  };
  const width =
    anySource.videoWidth ??
    anySource.naturalWidth ??
    anySource.displayWidth ??
    anySource.width;
  const height =
    anySource.videoHeight ??
    anySource.naturalHeight ??
    anySource.displayHeight ??
    anySource.height;
  if (typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0) {
    return { width, height };
  }
  return null;
}

function resolveInputBounds(
  delegate: ExtractorDelegate,
  options: WordLandmarkExtractorOptions,
): { maxWidth: number; maxHeight: number } {
  const defaults = EXTRACTOR_DEFAULTS_BY_DELEGATE[delegate];
  return {
    maxWidth:
      typeof options.maxInputWidth === 'number' && Number.isFinite(options.maxInputWidth) && options.maxInputWidth >= 16
        ? Math.trunc(options.maxInputWidth)
        : defaults.maxInputWidth,
    maxHeight:
      typeof options.maxInputHeight === 'number' && Number.isFinite(options.maxInputHeight) && options.maxInputHeight >= 16
        ? Math.trunc(options.maxInputHeight)
        : defaults.maxInputHeight,
  };
}

class WorkerWordExtractorRuntime implements WordExtractorRuntime {
  readonly kind = 'worker' as const;
  private activeDelegate: ExtractorDelegate;
  private activePoseStride: number;
  private readonly requestedDelegate: ExtractorDelegatePreference;
  private readonly initOptions: WordLandmarkExtractorOptions;
  private worker: Worker;
  private nextId = 1;
  private closed = false;
  private currentMetadata: ReturnType<typeof buildBrowserExtractorMetadata>;
  private readonly pending = new Map<
    number,
    {
      resolve: (response: WordExtractorWorkerResponse) => void;
      reject: (error: Error) => void;
    }
  >();

  private constructor(
    worker: Worker,
    requestedDelegate: ExtractorDelegatePreference,
    initialDelegate: ExtractorDelegate,
    initOptions: WordLandmarkExtractorOptions,
  ) {
    this.worker = worker;
    this.requestedDelegate = requestedDelegate;
    this.activeDelegate = initialDelegate;
    this.activePoseStride = EXTRACTOR_DEFAULTS_BY_DELEGATE[initialDelegate].poseStride;
    this.initOptions = initOptions;
    this.currentMetadata = buildBrowserExtractorMetadata(initialDelegate);
    this.worker.addEventListener('message', this.handleMessage);
    this.worker.addEventListener('error', this.handleWorkerError);
    this.worker.addEventListener('messageerror', this.handleWorkerError);
  }

  get delegate(): ExtractorDelegate {
    return this.activeDelegate;
  }

  get poseStride(): number {
    return this.activePoseStride;
  }

  get metadata() {
    return this.currentMetadata;
  }

  static async create(options: WordLandmarkExtractorOptions): Promise<WorkerWordExtractorRuntime> {
    const requestedDelegate: ExtractorDelegatePreference = options.delegate ?? 'auto';
    const initialDelegate: ExtractorDelegate = requestedDelegate === 'GPU' ? 'GPU' : 'CPU';
    // Classic worker (no type: 'module') so MediaPipe tasks-vision can call importScripts() for WASM.
    const worker = new Worker(new URL('./wordExtractor.worker.ts', import.meta.url));
    const runtime = new WorkerWordExtractorRuntime(
      worker,
      requestedDelegate,
      initialDelegate,
      options,
    );
    try {
      await runtime.initializeWorker(requestedDelegate);
      return runtime;
    } catch (error) {
      runtime.close();
      throw error;
    }
  }

  private async initializeWorker(delegate: ExtractorDelegatePreference): Promise<void> {
    const response = await this.send((id) => ({
      type: 'init',
      id,
      delegate,
      wasmPath: this.initOptions.wasmPath,
      assetBaseUrl: this.initOptions.assetBaseUrl,
      useCacheStorage: this.initOptions.useCacheStorage,
      poseStride: this.initOptions.poseStride,
    }));
    if (response.type !== 'ready') {
      throw new Error('Unexpected worker initialization response.');
    }
    this.currentMetadata = response.metadata;
    this.activeDelegate =
      response.delegate ??
      (response.metadata?.delegate === 'GPU' ? 'GPU' : 'CPU');
    this.activePoseStride =
      response.poseStride ?? EXTRACTOR_DEFAULTS_BY_DELEGATE[this.activeDelegate].poseStride;
  }

  private send(
    buildMessage: (id: number) => WordExtractorWorkerRequest,
    transfer: Transferable[] = [],
  ): Promise<WordExtractorWorkerResponse> {
    if (this.closed) {
      return Promise.reject(new Error('Word extractor runtime has been closed.'));
    }
    const id = this.nextId;
    this.nextId += 1;
    const message = buildMessage(id);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage(message, transfer);
    });
  }

  private async createScaledBitmap(source: ImageSource): Promise<ImageBitmap> {
    const dims = getImageSourceDimensions(source);
    if (dims) {
      const { maxWidth, maxHeight } = resolveInputBounds(this.activeDelegate, this.initOptions);
      const target = computeAspectPreservingSize(dims.width, dims.height, maxWidth, maxHeight);
      if (target) {
        try {
          return await createImageBitmap(source, {
            resizeWidth: target.width,
            resizeHeight: target.height,
            resizeQuality: 'medium',
          });
        } catch {
          // Fall back to unresized createImageBitmap if resize options are unsupported.
        }
      }
    }
    return createImageBitmap(source);
  }

  private async detectBitmapOnce(
    source: ImageSource,
    timestampMs: number,
  ): Promise<WordLandmarkFrameResult> {
    const bitmap = await this.createScaledBitmap(source);
    try {
      const response = await this.send(
        (id) => ({
          type: 'detect',
          id,
          bitmap,
          timestampMs,
        }),
        [bitmap],
      );
      if (response.type !== 'result') {
        throw new Error('Unexpected worker detection response.');
      }
      return {
        landmarks: new Float32Array(response.landmarksBuffer),
        mask: new Uint8Array(response.maskBuffer),
        timestampMs: response.timestampMs,
        detectMs: response.detectMs,
      };
    } catch (error) {
      try {
        bitmap.close();
      } catch {
        // Ignore if ownership already transferred.
      }
      throw error;
    }
  }

  async detectFrame(source: ImageSource, timestampMs: number): Promise<WordLandmarkFrameResult> {
    if (this.closed) {
      throw new Error('Word extractor runtime has been closed.');
    }
    if (typeof createImageBitmap !== 'function') {
      throw new Error('createImageBitmap is required for worker extraction.');
    }
    try {
      return await this.detectBitmapOnce(source, timestampMs);
    } catch (error) {
      if (this.requestedDelegate === 'auto' && this.activeDelegate === 'GPU' && !this.closed) {
        await this.initializeWorker('CPU');
        return this.detectBitmapOnce(source, timestampMs);
      }
      throw error;
    }
  }

  async reset(): Promise<void> {
    const response = await this.send((id) => ({ type: 'reset', id }));
    if (response.type !== 'reset-ok') {
      throw new Error('Unexpected worker reset response.');
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.worker.postMessage({ type: 'close' } satisfies WordExtractorWorkerRequest);
    } catch {
      // Ignore postMessage failure while shutting down.
    }
    this.worker.removeEventListener('message', this.handleMessage);
    this.worker.removeEventListener('error', this.handleWorkerError);
    this.worker.removeEventListener('messageerror', this.handleWorkerError);
    this.worker.terminate();
    this.rejectAll(new Error('Word extractor worker disposed.'));
  }

  private handleMessage = (event: MessageEvent<WordExtractorWorkerResponse>) => {
    const message = event.data;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    if (message.type === 'error') {
      entry.reject(new Error(message.error));
    } else {
      entry.resolve(message);
    }
  };

  private handleWorkerError = () => {
    this.rejectAll(new Error('Word extractor worker failed.'));
  };

  private rejectAll(error: Error) {
    for (const entry of this.pending.values()) {
      entry.reject(error);
    }
    this.pending.clear();
  }
}

class MainThreadWordExtractorRuntime implements WordExtractorRuntime {
  readonly kind = 'main' as const;
  private inner: WordLandmarkExtractor;
  private readonly requestedDelegate: ExtractorDelegatePreference;
  private readonly options: WordLandmarkExtractorOptions;
  private resizeCanvas: HTMLCanvasElement | null = null;
  private resizeCtx: CanvasRenderingContext2D | null = null;
  private closed = false;

  constructor(
    inner: WordLandmarkExtractor,
    options: WordLandmarkExtractorOptions = {},
  ) {
    this.inner = inner;
    this.requestedDelegate = options.delegate ?? 'auto';
    this.options = options;
  }

  get delegate(): ExtractorDelegate {
    return this.inner.delegate;
  }

  get poseStride(): number {
    return this.inner.poseStride;
  }

  get metadata() {
    return this.inner.metadata;
  }

  private prepareSource(source: ImageSource): ImageSource {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return source;
    }
    // ImageData cannot be drawn via drawImage without an intermediate canvas; skip resize if ImageData.
    if (typeof ImageData !== 'undefined' && source instanceof ImageData) {
      return source;
    }
    const dims = getImageSourceDimensions(source);
    if (!dims) {
      return source;
    }
    const { maxWidth, maxHeight } = resolveInputBounds(this.inner.delegate, this.options);
    const target = computeAspectPreservingSize(dims.width, dims.height, maxWidth, maxHeight);
    if (!target) {
      return source;
    }
    if (!this.resizeCanvas) {
      this.resizeCanvas = document.createElement('canvas');
      this.resizeCtx = this.resizeCanvas.getContext('2d', {
        colorSpace: 'srgb',
        willReadFrequently: false,
      });
    }
    if (!this.resizeCtx) {
      return source;
    }
    if (this.resizeCanvas.width !== target.width || this.resizeCanvas.height !== target.height) {
      this.resizeCanvas.width = target.width;
      this.resizeCanvas.height = target.height;
    }
    this.resizeCtx.drawImage(source as CanvasImageSource, 0, 0, target.width, target.height);
    return this.resizeCanvas;
  }

  async detectFrame(source: ImageSource, timestampMs: number): Promise<WordLandmarkFrameResult> {
    try {
      const prepared = this.prepareSource(source);
      return this.inner.detectFrame(prepared, timestampMs);
    } catch (error) {
      if (this.requestedDelegate === 'auto' && this.inner.delegate === 'GPU' && !this.closed) {
        this.inner.close();
        this.inner = await createWordLandmarkExtractor({
          ...this.options,
          delegate: 'CPU',
        });
        const prepared = this.prepareSource(source);
        return this.inner.detectFrame(prepared, timestampMs);
      }
      throw error;
    }
  }

  reset(): Promise<void> {
    return this.inner.reset();
  }

  close(): void {
    this.closed = true;
    this.resizeCanvas = null;
    this.resizeCtx = null;
    this.inner.close();
  }
}

export async function createWordExtractorRuntime(
  options: WordLandmarkExtractorOptions & { preferWorker?: boolean } = {},
): Promise<WordExtractorRuntime> {
  const preferWorker = options.preferWorker ?? true;
  if (
    preferWorker &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      return await WorkerWordExtractorRuntime.create(options);
    } catch {
      // Fall back to main-thread MediaPipe when workers are restricted or unsupported.
    }
  }

  const extractor = await createWordLandmarkExtractor(options);
  return new MainThreadWordExtractorRuntime(extractor, options);
}
