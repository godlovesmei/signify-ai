import type { ImageSource } from '@mediapipe/tasks-vision';

import {
  buildBrowserExtractorMetadata,
  type ExtractorDelegate,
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
  readonly metadata: ReturnType<typeof buildBrowserExtractorMetadata>;
  reset(): Promise<void>;
  close(): void;
}

class WorkerWordExtractorRuntime implements WordExtractorRuntime {
  readonly kind = 'worker' as const;
  readonly delegate: ExtractorDelegate;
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

  private constructor(worker: Worker, delegate: ExtractorDelegate) {
    this.worker = worker;
    this.delegate = delegate;
    this.currentMetadata = buildBrowserExtractorMetadata(delegate);
    this.worker.addEventListener('message', this.handleMessage);
    this.worker.addEventListener('error', this.handleWorkerError);
    this.worker.addEventListener('messageerror', this.handleWorkerError);
  }

  get metadata() {
    return this.currentMetadata;
  }

  static async create(options: WordLandmarkExtractorOptions): Promise<WorkerWordExtractorRuntime> {
    const delegate: ExtractorDelegate = options.delegate ?? 'CPU';
    // Classic worker (no type: 'module') so MediaPipe tasks-vision can call importScripts() for WASM.
    const worker = new Worker(new URL('./wordExtractor.worker.ts', import.meta.url));
    const runtime = new WorkerWordExtractorRuntime(worker, delegate);
    try {
      const response = await runtime.send((id) => ({
        type: 'init',
        id,
        delegate,
        wasmPath: options.wasmPath,
        assetBaseUrl: options.assetBaseUrl,
        useCacheStorage: options.useCacheStorage,
      }));
      if (response.type !== 'ready') {
        throw new Error('Unexpected worker initialization response.');
      }
      runtime.currentMetadata = response.metadata;
      return runtime;
    } catch (error) {
      runtime.close();
      throw error;
    }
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

  async detectFrame(source: ImageSource, timestampMs: number): Promise<WordLandmarkFrameResult> {
    if (this.closed) {
      throw new Error('Word extractor runtime has been closed.');
    }
    if (typeof createImageBitmap !== 'function') {
      throw new Error('createImageBitmap is required for worker extraction.');
    }
    const bitmap = await createImageBitmap(source);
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

  constructor(private readonly inner: WordLandmarkExtractor) {}

  get delegate(): ExtractorDelegate {
    return this.inner.delegate;
  }

  get metadata() {
    return this.inner.metadata;
  }

  detectFrame(source: ImageSource, timestampMs: number): WordLandmarkFrameResult {
    return this.inner.detectFrame(source, timestampMs);
  }

  reset(): Promise<void> {
    return this.inner.reset();
  }

  close(): void {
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
  return new MainThreadWordExtractorRuntime(extractor);
}
