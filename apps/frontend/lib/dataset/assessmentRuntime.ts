import type {
  AssessmentWorkerRequest,
  AssessmentWorkerResponse,
  ClientAssessmentPayload,
  ClientFallbackReason,
  ClipDeviceContext,
  LiveReadinessSnapshot,
} from "./assessmentTypes";

export type AssessmentRuntimeStatus = "idle" | "loading" | "ready" | "fallback";

export interface ClipAnalysisOutcome {
  assessment: ClientAssessmentPayload;
  isBlankDark: boolean;
}

export interface ContributionAssessmentRuntime {
  readonly status: AssessmentRuntimeStatus;
  readonly fallbackReason: ClientFallbackReason | null;
  readonly delegate: "GPU" | "CPU" | "none";
  ensureReady(): Promise<boolean>;
  analyzeLive(bitmap: ImageBitmap): Promise<LiveReadinessSnapshot>;
  analyzeClip(bitmaps: ImageBitmap[], device: ClipDeviceContext): Promise<ClipAnalysisOutcome>;
  close(): void;
}

const SLOW_FRAME_THRESHOLD_MS = 400;
const CONSECUTIVE_SLOW_LIMIT = 2;

export function supportsAssessmentWorker(): boolean {
  return (
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof createImageBitmap === "function"
  );
}

export function closeBitmapsSafely(bitmaps: ReadonlyArray<ImageBitmap>): void {
  for (const bitmap of bitmaps) {
    try {
      bitmap.close();
    } catch {
      // Ignore already-closed or transferred bitmaps.
    }
  }
}

export class WorkerContributionAssessmentRuntime implements ContributionAssessmentRuntime {
  private worker: Worker | null = null;
  private initPromise: Promise<boolean> | null = null;
  private nextId = 1;
  private closed = false;
  private slowCount = 0;
  private currentStatus: AssessmentRuntimeStatus = "idle";
  private currentFallback: ClientFallbackReason | null = null;
  private currentDelegate: "GPU" | "CPU" | "none" = "none";
  private readonly pending = new Map<
    number,
    {
      resolve: (response: AssessmentWorkerResponse) => void;
      reject: (error: Error) => void;
    }
  >();

  get status(): AssessmentRuntimeStatus {
    return this.currentStatus;
  }

  get fallbackReason(): ClientFallbackReason | null {
    return this.currentFallback;
  }

  get delegate(): "GPU" | "CPU" | "none" {
    return this.currentDelegate;
  }

  ensureReady(): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    if (this.currentStatus === "ready") return Promise.resolve(true);
    if (this.currentStatus === "fallback") return Promise.resolve(false);
    if (this.initPromise) return this.initPromise;

    if (!supportsAssessmentWorker()) {
      this.enterFallback("unsupported");
      return Promise.resolve(false);
    }

    this.currentStatus = "loading";
    this.initPromise = (async () => {
      try {
        // Classic worker (no type: "module") so MediaPipe tasks-vision can call importScripts().
        const worker = new Worker(new URL("./assessment.worker.ts", import.meta.url));
        this.worker = worker;
        worker.addEventListener("message", this.handleMessage);
        worker.addEventListener("error", this.handleWorkerError);
        worker.addEventListener("messageerror", this.handleWorkerError);

        const response = await this.send((id) => ({
          type: "init",
          id,
          useCacheStorage: true,
        }));
        if (this.closed || response.type !== "ready") {
          this.enterFallback("worker_error");
          return false;
        }
        this.currentDelegate = response.delegate;
        this.currentStatus = "ready";
        return true;
      } catch {
        this.enterFallback("worker_error");
        return false;
      } finally {
        this.initPromise = null;
      }
    })();

    return this.initPromise;
  }

  async analyzeLive(bitmap: ImageBitmap): Promise<LiveReadinessSnapshot> {
    if (this.closed || this.currentStatus !== "ready" || !this.worker) {
      bitmap.close();
      throw new Error("Assessment worker not ready.");
    }
    try {
      const response = await this.send(
        (id) => ({ type: "analyze-live", id, bitmap }),
        [bitmap],
      );
      if (response.type !== "live-result") {
        throw new Error("Unexpected live analysis response.");
      }
      if (response.snapshot.detectMs > SLOW_FRAME_THRESHOLD_MS) {
        this.slowCount += 1;
        if (this.slowCount >= CONSECUTIVE_SLOW_LIMIT) {
          this.enterFallback("low_end_device");
        }
      } else {
        this.slowCount = 0;
      }
      return response.snapshot;
    } catch (error) {
      try {
        bitmap.close();
      } catch {
        // Already transferred or closed.
      }
      throw error;
    }
  }

  async analyzeClip(
    bitmaps: ImageBitmap[],
    device: ClipDeviceContext,
  ): Promise<ClipAnalysisOutcome> {
    if (this.closed || this.currentStatus !== "ready" || !this.worker) {
      closeBitmapsSafely(bitmaps);
      throw new Error("Assessment worker not ready.");
    }
    try {
      const response = await this.send(
        (id) => ({ type: "analyze-clip", id, bitmaps, device }),
        bitmaps,
      );
      if (response.type !== "clip-result") {
        throw new Error("Unexpected clip analysis response.");
      }
      return {
        assessment: response.assessment,
        isBlankDark: response.isBlankDark,
      };
    } catch (error) {
      closeBitmapsSafely(bitmaps);
      throw error;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.disposeWorker();
  }

  private enterFallback(reason: ClientFallbackReason): void {
    this.currentStatus = "fallback";
    this.currentFallback = reason;
    this.currentDelegate = "none";
    this.disposeWorker();
  }

  private disposeWorker(): void {
    const worker = this.worker;
    this.worker = null;
    if (worker) {
      try {
        worker.postMessage({ type: "close" } satisfies AssessmentWorkerRequest);
      } catch {
        // Ignore shutdown errors.
      }
      worker.removeEventListener("message", this.handleMessage);
      worker.removeEventListener("error", this.handleWorkerError);
      worker.removeEventListener("messageerror", this.handleWorkerError);
      worker.terminate();
    }
    const err = new Error("Assessment worker closed.");
    for (const entry of this.pending.values()) {
      entry.reject(err);
    }
    this.pending.clear();
  }

  private send(
    build: (id: number) => AssessmentWorkerRequest,
    transfer: Transferable[] = [],
  ): Promise<AssessmentWorkerResponse> {
    if (this.closed || !this.worker) {
      return Promise.reject(new Error("Assessment worker unavailable."));
    }
    const id = this.nextId;
    this.nextId += 1;
    const message = build(id);
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage(message, transfer);
    });
  }

  private handleMessage = (event: MessageEvent<AssessmentWorkerResponse>) => {
    const msg = event.data;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    this.pending.delete(msg.id);
    if (msg.type === "error") {
      entry.reject(new Error(msg.error));
    } else {
      entry.resolve(msg);
    }
  };

  private handleWorkerError = () => {
    this.enterFallback("worker_error");
  };
}

export function createContributionAssessmentRuntime(): ContributionAssessmentRuntime {
  return new WorkerContributionAssessmentRuntime();
}
