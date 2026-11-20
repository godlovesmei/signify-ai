import { resolveBackendServiceOrigins } from '@/lib/dataset/config';

export function getWordApiConfig() {
  return resolveBackendServiceOrigins({
    apiUrlValue: process.env.NEXT_PUBLIC_WORDS_API_URL,
    unavailableMessage: 'Word API configuration is unavailable.',
    localModeForbiddenMessage: 'Local Word API mode cannot be used in production.',
    productionOriginMessage: 'Production Word API URL must use a public HTTPS origin.',
  });
}
