import { createWordLandmarkExtractor, type WordLandmarkExtractor } from './wordLandmarkExtractor';
import type { WordExtractorWorkerRequest, WordExtractorWorkerResponse } from './wordWorkerMessages';

let extractor: WordLandmarkExtractor | null = null;

function postError(id: number, error: unknown): void {
  const response: WordExtractorWorkerResponse = {
    type: 'error',
    id,
    error: error instanceof Error ? error.message : 'Word landmark extraction failed',
  };
  self.postMessage(response);
}

self.onmessage = async (event: MessageEvent<WordExtractorWorkerRequest>) => {
  const message = event.data;

  if (message.type === 'close') {
    extractor?.close();
    extractor = null;
    return;
  }

  if (message.type === 'init') {
    try {
      extractor?.close();
      extractor = await createWordLandmarkExtractor({
        delegate: message.delegate,
        wasmPath: message.wasmPath,
        assetBaseUrl: message.assetBaseUrl,
        useCacheStorage: message.useCacheStorage,
        poseStride: message.poseStride,
      });
      const response: WordExtractorWorkerResponse = {
        type: 'ready',
        id: message.id,
        delegate: extractor.delegate,
        poseStride: extractor.poseStride,
        webglRenderer: extractor.webglRenderer,
        fallbackReason: extractor.fallbackReason,
        metadata: extractor.metadata,
      };
      self.postMessage(response);
    } catch (error) {
      extractor = null;
      postError(message.id, error);
    }
    return;
  }

  if (message.type === 'reset') {
    try {
      if (!extractor) {
        throw new Error('Word extractor worker is not initialized.');
      }
      await extractor.reset();
      const response: WordExtractorWorkerResponse = { type: 'reset-ok', id: message.id };
      self.postMessage(response);
    } catch (error) {
      postError(message.id, error);
    }
    return;
  }

  if (message.type === 'detect') {
    try {
      if (!extractor) {
        throw new Error('Word extractor worker is not initialized.');
      }
      const detected = extractor.detectFrame(message.bitmap, message.timestampMs);
      const landmarksBuffer = detected.landmarks.buffer.slice(0) as ArrayBuffer;
      const maskBuffer = detected.mask.buffer.slice(0) as ArrayBuffer;
      const response: WordExtractorWorkerResponse = {
        type: 'result',
        id: message.id,
        timestampMs: detected.timestampMs,
        detectMs: detected.detectMs,
        poseStride: detected.poseStride ?? extractor.poseStride,
        landmarksBuffer,
        maskBuffer,
      };
      self.postMessage(response, { transfer: [landmarksBuffer, maskBuffer] });
    } catch (error) {
      postError(message.id, error);
    } finally {
      message.bitmap.close();
    }
  }
};

export {};
