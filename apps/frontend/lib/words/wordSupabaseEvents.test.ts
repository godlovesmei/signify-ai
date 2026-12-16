import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WordPredictRequest } from './wordApi';
import type { BrowserWordInferenceResult } from './wordOnnxSession';
import {
  hashWordPredictPayload,
  listClientWordEvents,
  recordClientWordEvent,
} from './wordSupabaseEvents';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
}));

vi.mock('@/utils/supabase/client', () => ({
  createClient: () => ({
    rpc: mocks.rpc,
    from: mocks.from,
  }),
}));

function samplePayload(): WordPredictRequest {
  const frameLandmarks = Array.from({ length: 49 }, () => [0.5, 0.5] as [number, number]);
  const frameMask = Array.from({ length: 49 }, () => 1 as 0 | 1);
  return {
    attempt_id: '11111111-1111-4111-8111-111111111111',
    model_version: 'temporal-v2',
    feature_version: 'bisindo.xy49.v2',
    extractor_id: 'a'.repeat(64),
    final: true,
    orientation: 'unmirrored',
    width: 640,
    height: 480,
    timestamps_ms: [0, 67],
    landmarks: [frameLandmarks, frameLandmarks],
    mask: [frameMask, frameMask],
  };
}

function sampleInference(): BrowserWordInferenceResult {
  return {
    attempt_id: '11111111-1111-4111-8111-111111111111',
    model_version: 'temporal-v2',
    feature_version: 'bisindo.xy49.v2',
    policy_status: 'development_only',
    release_stage: 'experimental',
    decision: 'RECOGNIZED',
    label: 'Halo',
    class_index: 11,
    confidence: 0.96,
    margin: 0.91,
    energy: -6.42,
    reason: null,
    top_k: [{ label: 'Halo', confidence: 0.96 }],
    quality: null,
    preprocess_ms: 0.3,
    inference_ms: 1.4,
    processing_ms: 3.1,
  };
}

describe('wordSupabaseEvents', () => {
  beforeEach(() => {
    mocks.rpc.mockReset();
    mocks.from.mockReset();
    mocks.select.mockReset();
    mocks.order.mockReset();
    mocks.range.mockReset();

    const queryChain = {
      select: mocks.select,
      order: mocks.order,
      range: mocks.range,
    };
    mocks.from.mockReturnValue(queryChain);
    mocks.select.mockReturnValue(queryChain);
    mocks.order.mockReturnValue(queryChain);
  });

  it('produces stable SHA-256 hashes and records client events via owner-bound RPC', async () => {
    const payload = samplePayload();
    const h1 = await hashWordPredictPayload(payload);
    const h2 = await hashWordPredictPayload({ ...payload });
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(h1).toBe(h2);

    const inferred = sampleInference();
    mocks.rpc.mockResolvedValueOnce({
      data: {
        event: {
          id: '22222222-2222-4222-8222-222222222222',
          created_at: '2026-11-26T00:00:00Z',
          result: inferred,
        },
        replayed: false,
      },
      error: null,
    });

    const recorded = await recordClientWordEvent(payload, inferred);
    expect(recorded.event_id).toBe('22222222-2222-4222-8222-222222222222');
    expect(recorded.label).toBe('Halo');
    expect(recorded.energy).toBe(-6.42);
    expect(recorded.replayed).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledWith('word_record_client_event', {
      p_attempt_id: payload.attempt_id,
      p_payload_hash: h1,
      p_model_version: 'temporal-v2',
      p_result: inferred,
    });
  });

  it('maps RPC rate-limit, conflict, and auth errors to typed WordApiError statuses', async () => {
    const payload = samplePayload();
    const inferred = sampleInference();

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'Word recognition rate limit exceeded' },
    });
    await expect(recordClientWordEvent(payload, inferred)).rejects.toMatchObject({
      status: 429,
      code: 'rate_limit_exceeded',
      retryable: true,
    });

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '23514', message: 'Attempt payload changed' },
    });
    await expect(recordClientWordEvent(payload, inferred)).rejects.toMatchObject({
      status: 409,
      code: 'attempt_conflict',
      retryable: false,
    });

    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'Authentication required' },
    });
    await expect(recordClientWordEvent(payload, inferred)).rejects.toMatchObject({
      status: 401,
      code: 'authentication_required',
      retryable: false,
    });
  });

  it('lists owner word events via RLS query with pagination', async () => {
    const inferred = sampleInference();
    mocks.range.mockResolvedValueOnce({
      data: [
        { id: 'ev-1', created_at: '2026-11-26T00:02:00Z', result: inferred },
        { id: 'ev-2', created_at: '2026-11-26T00:01:00Z', result: { ...inferred, decision: 'UNRECOGNIZED', label: null } },
        { id: 'ev-3', created_at: '2026-11-26T00:00:00Z', result: inferred },
      ],
      error: null,
    });

    const page = await listClientWordEvents(2, 0);
    expect(page.items).toHaveLength(2);
    expect(page.next_offset).toBe(2);
    expect(page.items[0].event_id).toBe('ev-1');
    expect(page.items[1].decision).toBe('UNRECOGNIZED');
  });

  it('degrades gracefully to local session results when temporal word migrations are not yet applied remotely', async () => {
    const payload = samplePayload();
    const inferred = sampleInference();
    mocks.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST202', message: 'Could not find the function public.word_record_client_event in the schema cache' },
    });
    const fallback = await recordClientWordEvent(payload, inferred);
    expect(fallback.event_id).toBe(payload.attempt_id);
    expect(fallback.label).toBe('Halo');
    expect(fallback.persisted).toBe(false);

    mocks.range.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST205', message: 'Could not find the table public.word_recognition_events in the schema cache' },
    });
    const emptyPage = await listClientWordEvents(20, 0);
    expect(emptyPage).toEqual({ items: [], next_offset: null });
  });
});
