import { resolveBackendServiceOrigins } from '@/lib/dataset/config';

export type WordInferenceMode = 'browser-onnx' | 'api';

export function getWordInferenceMode(): WordInferenceMode {
  const explicit = process.env.NEXT_PUBLIC_WORDS_INFERENCE_MODE?.trim().toLowerCase();
  if (explicit === 'api') return 'api';
  return 'browser-onnx';
}

export function getWordApiConfig() {
  return resolveBackendServiceOrigins({
    apiUrlValue: process.env.NEXT_PUBLIC_WORDS_API_URL,
    unavailableMessage: 'Word API configuration is unavailable.',
    localModeForbiddenMessage: 'Local Word API mode cannot be used in production.',
    productionOriginMessage: 'Production Word API URL must use a public HTTPS origin.',
  });
}
