import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WordApiError, wordApi, wordErrorKey } from './wordApi';
import type { WordPredictRequest } from './wordApi';

const { getSession, refreshSession } = vi.hoisted(() => ({
  getSession: vi.fn(),
  refreshSession: vi.fn(),
}));

vi.mock('@/utils/supabase/client', () => ({
  createClient: () => ({ auth: { getSession, refreshSession } }),
}));

const session = { access_token: 'synthetic-word-token', expires_at: 9_999_999_999 };

function samplePredictPayload(): WordPredictRequest {
  const frameLandmarks = Array.from({ length: 49 }, () => [0.5, 0.5] as [number, number]);
  const frameMask = Array.from({ length: 49 }, () => 1 as 0 | 1);
  return {
    attempt_id: '11111111-1111-4111-8111-111111111111',
    model_version: 'baseline-v1',
    feature_version: 'bisindo.xy49.v1',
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

describe('wordApi', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_WORDS_INFERENCE_MODE', 'api');
    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'true');
    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'http://127.0.0.1:8001');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55431');
    getSession.mockResolvedValue({ data: { session }, error: null });
    refreshSession.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('fetches config, events, and posts predict with bearer JWT and no-store flags', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ ready: true, model_version: 'baseline-v1' })))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ attempt_id: '11111111-1111-4111-8111-111111111111', decision: 'RECOGNIZED', label: 'Halo' })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ items: [], next_offset: null })));
    vi.stubGlobal('fetch', fetcher);

    const config = await wordApi.getConfig();
    expect(config.ready).toBe(true);

    const payload = samplePredictPayload();
    const predicted = await wordApi.predict(payload);
    expect(predicted.decision).toBe('RECOGNIZED');
    expect(predicted.label).toBe('Halo');

    const events = await wordApi.listEvents(25, 10);
    expect(events.items).toEqual([]);

    expect(fetcher).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:8001/api/v1/words/predict',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer synthetic-word-token',
          'Content-Type': 'application/json',
        },
        cache: 'no-store',
        redirect: 'error',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }),
    );
    expect(fetcher).toHaveBeenNthCalledWith(
      3,
      'http://127.0.0.1:8001/api/v1/words/events?limit=25&offset=10',
      expect.any(Object),
    );
  });

  it('refreshes near-expiry tokens and rejects missing sessions without calling fetch', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ready: true })));
    vi.stubGlobal('fetch', fetcher);

    getSession.mockResolvedValueOnce({ data: { session: { ...session, expires_at: 1 } }, error: null });
    refreshSession.mockResolvedValueOnce({ data: { session }, error: null });
    await wordApi.getConfig();
    expect(refreshSession).toHaveBeenCalledOnce();

    getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
    await expect(wordApi.getConfig()).rejects.toMatchObject({ status: 401, code: 'authentication_required' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('blocks oversized predict bodies client-side and parses safe error codes', async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'inference_timeout', message: 'secret detail', retryable: true } }),
        { status: 504 },
      ),
    );
    vi.stubGlobal('fetch', fetcher);

    await expect(wordApi.predict(samplePredictPayload(), { maxBodyBytes: 128 })).rejects.toMatchObject({
      status: 413,
      code: 'sequence_too_large',
      retryable: false,
    });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(wordApi.predict(samplePredictPayload())).rejects.toMatchObject({
      status: 504,
      code: 'inference_timeout',
      message: 'inference_timeout',
      retryable: true,
    });

    expect(wordErrorKey(new WordApiError(409, 'model_contract_mismatch'))).toBe('contractMismatch');
    expect(wordErrorKey(new WordApiError(409, 'attempt_conflict'))).toBe('conflict');
    expect(wordErrorKey(new WordApiError(504, 'inference_timeout', true))).toBe('timeout');
    expect(wordErrorKey(new WordApiError(429, 'inference_capacity', true))).toBe('capacity');
  });
});
