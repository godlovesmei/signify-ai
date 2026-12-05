import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWordApiConfig, getWordInferenceMode } from './wordConfig';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getWordApiConfig', () => {
  it('allows explicit loopback origins in local development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'true');
    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'http://127.0.0.1:8001');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55431');

    expect(getWordApiConfig()).toEqual({
      apiUrl: 'http://127.0.0.1:8001',
      authUrl: 'http://127.0.0.1:55431',
    });

    for (const badUrl of ['', 'http://localhost:8001', 'https://remote.invalid', 'http://127.0.0.1:8001/api']) {
      vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', badUrl);
      expect(() => getWordApiConfig()).toThrow();
    }
  });

  it('requires public HTTPS origins in production and rejects local mode', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'false');
    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'https://words.example.com/');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co/');

    expect(getWordApiConfig()).toEqual({
      apiUrl: 'https://words.example.com',
      authUrl: 'https://project.supabase.co',
    });

    for (const badUrl of [
      '',
      'http://words.example.com',
      'https://127.0.0.1',
      'https://words.example.com:8001',
      'https://words.example.com/path',
    ]) {
      vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', badUrl);
      expect(() => getWordApiConfig()).toThrow();
    }

    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'https://words.example.com');
    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'true');
    expect(() => getWordApiConfig()).toThrow(/cannot be used in production/i);

    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'false');
    vi.stubEnv('NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV', 'true');
    expect(() => getWordApiConfig()).toThrow(/cannot be used in production/i);
  });

  it('allows explicit loopback word backend against hosted Supabase only in opted-in development', () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('NEXT_PUBLIC_DATASET_LOCAL', 'false');
    vi.stubEnv('NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV', 'true');
    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'http://127.0.0.1:8001');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co/');

    expect(getWordApiConfig()).toEqual({
      apiUrl: 'http://127.0.0.1:8001',
      authUrl: 'https://project.supabase.co',
    });

    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:55431');
    expect(() => getWordApiConfig()).toThrow();
  });

  it('defaults to browser-onnx even if NEXT_PUBLIC_WORDS_API_URL is set unless explicit api mode is opted in', () => {
    vi.stubEnv('NEXT_PUBLIC_WORDS_INFERENCE_MODE', '');
    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', '');
    expect(getWordInferenceMode()).toBe('browser-onnx');

    vi.stubEnv('NEXT_PUBLIC_WORDS_API_URL', 'http://127.0.0.1:8001');
    expect(getWordInferenceMode()).toBe('browser-onnx');

    vi.stubEnv('NEXT_PUBLIC_WORDS_INFERENCE_MODE', 'browser-onnx');
    expect(getWordInferenceMode()).toBe('browser-onnx');

    vi.stubEnv('NEXT_PUBLIC_WORDS_INFERENCE_MODE', 'api');
    expect(getWordInferenceMode()).toBe('api');
  });
});
