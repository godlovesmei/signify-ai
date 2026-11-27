import { createClient } from '@/utils/supabase/client';
import type { Json } from '@/utils/supabase/database.types';
import {
  WordApiError,
  type WordEventsPage,
  type WordPredictRequest,
  type WordPredictionResponse,
} from './wordApi';
import { sha256Hex, type BrowserWordInferenceResult } from './wordOnnxSession';

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return (
    '{' +
    keys
      .filter((k) => record[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`)
      .join(',') +
    '}'
  );
}

export async function hashWordPredictPayload(
  payload: WordPredictRequest,
): Promise<string> {
  const encoded = new TextEncoder().encode(canonicalJson(payload));
  return sha256Hex(encoded.buffer);
}

function mapStoredEventRow(
  row: { id: string; created_at: string; result: unknown },
  replayed = false,
): WordPredictionResponse {
  const result = (row.result ?? {}) as Record<string, unknown>;
  return {
    attempt_id: String(result.attempt_id ?? ''),
    event_id: row.id,
    created_at: row.created_at,
    replayed,
    model_version: String(result.model_version ?? ''),
    feature_version: String(result.feature_version ?? ''),
    policy_status: String(result.policy_status ?? 'development_only'),
    release_stage: String(result.release_stage ?? 'experimental'),
    decision: (result.decision as WordPredictionResponse['decision']) ?? 'UNRECOGNIZED',
    label: typeof result.label === 'string' ? result.label : null,
    class_index: typeof result.class_index === 'number' ? result.class_index : null,
    confidence: typeof result.confidence === 'number' ? result.confidence : null,
    margin: typeof result.margin === 'number' ? result.margin : null,
    energy: typeof result.energy === 'number' ? result.energy : null,
    reason: typeof result.reason === 'string' ? result.reason : null,
    top_k: Array.isArray(result.top_k)
      ? (result.top_k as WordPredictionResponse['top_k'])
      : [],
    quality:
      result.quality && typeof result.quality === 'object'
        ? (result.quality as WordPredictionResponse['quality'])
        : null,
    inference_ms: typeof result.inference_ms === 'number' ? result.inference_ms : 0,
    processing_ms: typeof result.processing_ms === 'number' ? result.processing_ms : 0,
  };
}

function isMissingSchemaError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (
    error.code === 'PGRST202' ||
    error.code === 'PGRST205' ||
    error.code === '42883' ||
    error.code === '42P01'
  ) {
    return true;
  }
  const msg = (error.message ?? '').toLowerCase();
  return (
    msg.includes('could not find the function') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

function mapSupabaseRpcError(error: { code?: string; message?: string }): WordApiError {
  const msg = (error.message ?? '').toLowerCase();
  if (error.code === '42501' || msg.includes('authentication')) {
    return new WordApiError(401, 'authentication_required', false);
  }
  if (msg.includes('rate limit') || error.code === 'P0001') {
    return new WordApiError(429, 'rate_limit_exceeded', true);
  }
  if (msg.includes('payload changed')) {
    return new WordApiError(409, 'attempt_conflict', false);
  }
  if (msg.includes('model') || error.code === '23503' || error.code === '23514') {
    return new WordApiError(409, 'model_contract_mismatch', false);
  }
  return new WordApiError(503, 'event_store_unavailable', true);
}

export async function recordClientWordEvent(
  payload: WordPredictRequest,
  result: BrowserWordInferenceResult,
): Promise<WordPredictionResponse> {
  const supabase = createClient();
  const payloadHash = await hashWordPredictPayload(payload);

  const { data, error } = await supabase.rpc('word_record_client_event', {
    p_attempt_id: payload.attempt_id,
    p_payload_hash: payloadHash,
    p_model_version: result.model_version,
    p_result: result as unknown as Json,
  });

  if (error) {
    if (isMissingSchemaError(error)) {
      return {
        ...result,
        event_id: payload.attempt_id,
        created_at: new Date().toISOString(),
        replayed: false,
        persisted: false,
      };
    }
    throw mapSupabaseRpcError(error);
  }

  if (!data || typeof data !== 'object') {
    throw new WordApiError(503, 'event_store_unavailable', true);
  }

  const envelope = data as {
    event?: { id: string; created_at: string; result: unknown };
    replayed?: boolean;
  };
  if (!envelope.event?.id) {
    throw new WordApiError(503, 'event_store_unavailable', true);
  }
  return {
    ...mapStoredEventRow(envelope.event, Boolean(envelope.replayed)),
    persisted: true,
  };
}

export async function listClientWordEvents(
  limit = 20,
  offset = 0,
): Promise<WordEventsPage> {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const safeOffset = Math.max(0, Math.trunc(offset));
  const supabase = createClient();

  const { data, error } = await supabase
    .from('word_recognition_events')
    .select('id, created_at, result')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .range(safeOffset, safeOffset + safeLimit);

  if (error) {
    if (isMissingSchemaError(error)) {
      return { items: [], next_offset: null };
    }
    throw mapSupabaseRpcError(error);
  }

  const rows = data ?? [];
  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;

  return {
    items: pageRows.map((row) => mapStoredEventRow(row, false)),
    next_offset: hasMore ? safeOffset + safeLimit : null,
  };
}
