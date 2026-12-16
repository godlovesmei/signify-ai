import type {
  ExtractorDelegate,
  ExtractorDelegatePreference,
  buildBrowserExtractorMetadata,
} from './extractorConfig';

export type WordExtractorWorkerRequest =
  | {
      type: 'init';
      id: number;
      delegate: ExtractorDelegatePreference;
      wasmPath?: string;
      assetBaseUrl?: string;
      useCacheStorage?: boolean;
      poseStride?: number;
    }
  | {
      type: 'detect';
      id: number;
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | {
      type: 'reset';
      id: number;
    }
  | {
      type: 'close';
    };

export type WordExtractorWorkerResponse =
  | {
      type: 'ready';
      id: number;
      delegate: ExtractorDelegate;
      poseStride: number;
      webglRenderer?: string | null;
      fallbackReason?: string | null;
      metadata: ReturnType<typeof buildBrowserExtractorMetadata>;
    }
  | {
      type: 'result';
      id: number;
      timestampMs: number;
      detectMs: number;
      poseStride?: number;
      landmarksBuffer: ArrayBuffer;
      maskBuffer: ArrayBuffer;
    }
  | {
      type: 'reset-ok';
      id: number;
    }
  | {
      type: 'error';
      id: number;
      error: string;
    };
