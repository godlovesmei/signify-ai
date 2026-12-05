import type { ExtractorDelegate, buildBrowserExtractorMetadata } from './extractorConfig';

export type WordExtractorWorkerRequest =
  | {
      type: 'init';
      id: number;
      delegate: ExtractorDelegate;
      wasmPath?: string;
      assetBaseUrl?: string;
      useCacheStorage?: boolean;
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
      metadata: ReturnType<typeof buildBrowserExtractorMetadata>;
    }
  | {
      type: 'result';
      id: number;
      timestampMs: number;
      detectMs: number;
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
