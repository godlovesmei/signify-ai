import { createClient } from '@/utils/supabase/client';
import { getWordApiConfig, getWordInferenceMode } from './wordConfig';
import {
  loadWordBrowserManifest,
  manifestToWordConfig,
  preloadWordOnnxSession,
  runBrowserWordPrediction,
} from './wordOnnxSession';
import {
  listClientWordEvents,
  recordClientWordEvent,
} from './wordSupabaseEvents';

export const DEFAULT_WORD_MAX_BODY_BYTES = 524_288;
export const DEFAULT_WORD_MAX_FRAMES = 150;

export type WordDecision = 'RECOGNIZED' | 'UNRECOGNIZED' | 'INVALID_INPUT';

export interface SegmentationConfig {
  version: string;
  status: string;
  prebuffer_ms: number;
  start_frames: number;
  start_velocity: number;
  stop_velocity: number;
  resume_velocity?: number;
  velocity_ema_alpha?: number;
  quiet_spike_grace?: number;
  end_pause_ms: number;
  rearm_ms: number;
  minimum_segment_ms: number;
  maximum_segment_ms: number;
  tracking_gap_ms: number;
  hand_exit_commit_ms?: number | null;
  hand_exit_anchor_last_hand?: boolean;
  bypass_rearm_on_hand_exit?: boolean;
  min_peak_velocity?: number;
  min_active_frames?: number;
  interaction: string;
}

export interface WordConfigResponse {
  ready: boolean;
  task: string;
  model_version: string | null;
  architecture: string | null;
  labels: string[];
  preprocess: Record<string, unknown>;
  feature_version: string;
  extractor: Record<string, unknown> | null;
  extractor_id: string | null;
  policy: {
    threshold: number;
    margin: number;
    temperature?: number;
    energy_threshold?: number | null;
    status: string;
    ood_validated?: boolean;
    origin?: string;
    note?: string;
  } | null;
  release_stage: string;
  stream: {
    segmentation_location: string;
    unit: string;
    per_word_buttons: boolean;
    single_hand_is_valid: boolean;
    segmentation: SegmentationConfig;
  };
  inference_device: string;
  max_frames: number;
  max_body_bytes: number;
  event_store_ready: boolean;
}

export interface WordPredictRequest {
  attempt_id: string;
  model_version: string;
  feature_version: string;
  extractor_id: string;
  final: true;
  orientation: 'unmirrored';
  width: number;
  height: number;
  timestamps_ms: number[];
  landmarks: [number, number][][];
  mask: (0 | 1)[][];
}

export interface WordTopKItem {
  label: string;
  confidence: number;
}

export interface WordSequenceQuality {
  hand_fraction: number;
  shoulder_fraction: number;
  source_frames: number;
  trimmed_frames: number;
  steps?: number;
  duration_ms?: number;
  scale_pixels?: number;
}

export interface WordPredictionResponse {
  attempt_id: string;
  event_id: string;
  created_at: string;
  replayed: boolean;
  persisted?: boolean;
  model_version: string;
  feature_version: string;
  policy_status: string;
  release_stage: string;
  decision: WordDecision;
  label: string | null;
  class_index: number | null;
  confidence: number | null;
  margin: number | null;
  energy?: number | null;
  reason: string | null;
  top_k: WordTopKItem[];
  quality: WordSequenceQuality | null;
  preprocess_ms?: number;
  inference_ms: number;
  processing_ms: number;
}

export interface WordEventsPage {
  items: WordPredictionResponse[];
  next_offset: number | null;
}

export class WordApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly retryable: boolean = false,
  ) {
    super(code);
    this.name = 'WordApiError';
  }
}

async function accessToken(): Promise<string> {
  const auth = createClient().auth;
  const { data, error } = await auth.getSession();
  let session = data.session;
  if (error || !session) {
    throw new WordApiError(401, 'authentication_required', false);
  }
  if (!session.expires_at || session.expires_at <= Date.now() / 1000 + 15) {
    const refreshed = await auth.refreshSession();
    session = refreshed.data.session;
    if (
      refreshed.error ||
      !session ||
      !session.expires_at ||
      session.expires_at <= Date.now() / 1000
    ) {
      throw new WordApiError(401, 'invalid_token', false);
    }
  }
  return session.access_token;
}

function apiUrl(path: string): string {
  try {
    return getWordApiConfig().apiUrl + path;
  } catch {
    throw new WordApiError(503, 'word_configuration_unavailable', false);
  }
}

function parseErrorBody(body: unknown): { code: string; retryable: boolean } {
  if (typeof body === 'object' && body && 'error' in body) {
    const error = (body as { error: unknown }).error;
    if (typeof error === 'object' && error) {
      const record = error as Record<string, unknown>;
      const code =
        typeof record.code === 'string' && /^[a-z_]{1,80}$/.test(record.code)
          ? record.code
          : 'request_failed';
      const retryable = typeof record.retryable === 'boolean' ? record.retryable : false;
      return { code, retryable };
    }
  }
  return { code: 'request_failed', retryable: false };
}

function serializedBody(
  payload: WordPredictRequest,
  maxBodyBytes: number,
): string {
  const encoded = JSON.stringify(payload);
  const byteLength = new TextEncoder().encode(encoded).byteLength;
  if (byteLength > maxBodyBytes) {
    throw new WordApiError(413, 'sequence_too_large', false);
  }
  return encoded;
}

async function request<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    bodyText?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const url = apiUrl(path);
  const token = await accessToken();
  const method = options.method ?? 'GET';

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.bodyText === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    body: options.bodyText,
    signal: options.signal,
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new WordApiError(0, 'network_error', true);
  });

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsed = parseErrorBody(body);
    const defaultRetryable = [429, 503, 504].includes(response.status);
    throw new WordApiError(
      response.status,
      parsed.code,
      parsed.retryable || defaultRetryable,
    );
  }

  return body as T;
}

export const wordApi = {
  async getConfig(signal?: AbortSignal): Promise<WordConfigResponse> {
    if (getWordInferenceMode() === 'browser-onnx') {
      const manifest = await loadWordBrowserManifest(signal);
      return manifestToWordConfig(manifest);
    }
    return request<WordConfigResponse>('/api/v1/words/config', { signal });
  },

  async preloadModel(signal?: AbortSignal): Promise<{ warmupMs: number; modelVersion: string } | null> {
    if (getWordInferenceMode() !== 'browser-onnx') {
      return null;
    }
    return preloadWordOnnxSession(signal);
  },

  async predict(
    payload: WordPredictRequest,
    options: {
      signal?: AbortSignal;
      maxBodyBytes?: number;
      persistEvent?: boolean;
      awaitPersist?: boolean;
      onPersisted?: (event: WordPredictionResponse) => void;
      onPersistError?: (error: unknown) => void;
    } = {},
  ): Promise<WordPredictionResponse> {
    if (payload.final !== true || payload.orientation !== 'unmirrored') {
      throw new WordApiError(422, 'invalid_sequence', false);
    }
    if (getWordInferenceMode() === 'browser-onnx') {
      const inferred = await runBrowserWordPrediction(payload, options.signal);
      const immediateResponse: WordPredictionResponse = {
        ...inferred,
        event_id: payload.attempt_id,
        created_at: new Date().toISOString(),
        replayed: false,
        persisted: false,
      };
      if (options.persistEvent === false) {
        return immediateResponse;
      }
      if (options.awaitPersist === true) {
        return recordClientWordEvent(payload, inferred);
      }
      // Fire-and-forget persistence off the critical render / activeRequest path.
      const runPersist = () => {
        void recordClientWordEvent(payload, inferred)
          .then((persisted) => {
            options.onPersisted?.(persisted);
          })
          .catch((error: unknown) => {
            options.onPersistError?.(error);
          });
      };
      if (typeof setTimeout === 'function') {
        setTimeout(runPersist, 0);
      } else {
        queueMicrotask(runPersist);
      }
      return immediateResponse;
    }
    const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_WORD_MAX_BODY_BYTES;
    const bodyText = serializedBody(payload, maxBodyBytes);
    return request<WordPredictionResponse>('/api/v1/words/predict', {
      method: 'POST',
      bodyText,
      signal: options.signal,
    });
  },

  async listEvents(
    limit = 20,
    offset = 0,
    signal?: AbortSignal,
  ): Promise<WordEventsPage> {
    if (getWordInferenceMode() === 'browser-onnx') {
      return listClientWordEvents(limit, offset);
    }
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const safeOffset = Math.max(0, Math.trunc(offset));
    const params = new URLSearchParams({
      limit: String(safeLimit),
      offset: String(safeOffset),
    });
    return request<WordEventsPage>(`/api/v1/words/events?${params}`, { signal });
  },
};

export function wordErrorKey(error: unknown) {
  if (!(error instanceof WordApiError)) return 'network';
  if (error.status === 401) return 'unauthorized';
  if (error.status === 403) return 'forbidden';
  if (error.status === 409) {
    return error.code === 'model_contract_mismatch' ? 'contractMismatch' : 'conflict';
  }
  if (error.status === 413) return 'tooLarge';
  if (error.status === 422) return 'invalidSequence';
  if (error.status === 429) return 'capacity';
  if (error.status === 504) return 'timeout';
  if (error.status === 503) return 'unavailable';
  return 'network';
}
