function configuredWordOrigin(value: string | undefined, local: boolean): string {
  if (!value || value !== value.trim()) {
    throw new Error('Word API configuration is unavailable.');
  }
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Word API URL must be an origin without credentials, paths, or queries.');
  }
  const loopback = url.protocol === 'http:' && url.hostname === '127.0.0.1' && Boolean(url.port);
  const publicHost =
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) &&
    !/^[\d.]+$/.test(url.hostname) &&
    !/\.(?:localhost|local|internal)$/i.test(url.hostname);

  if (local ? !loopback : url.protocol !== 'https:' || !publicHost || Boolean(url.port)) {
    throw new Error(
      local
        ? 'Local Word API configuration is unavailable.'
        : 'Production Word API URL must use a public HTTPS origin.',
    );
  }
  return url.origin;
}

export function getWordApiConfig() {
  const local = process.env.NEXT_PUBLIC_DATASET_LOCAL === 'true';
  if (local && process.env.NODE_ENV === 'production') {
    throw new Error('Local Word API mode cannot be used in production.');
  }
  return {
    apiUrl: configuredWordOrigin(process.env.NEXT_PUBLIC_WORDS_API_URL, local),
    authUrl: configuredWordOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL, local),
  };
}
