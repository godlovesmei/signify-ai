function configuredOrigin(
  value: string | undefined,
  local: boolean,
  unavailableMessage = "Dataset configuration is unavailable.",
  productionErrorMessage = "Dataset production URLs must use public HTTPS origins.",
): string {
  if (!value || value !== value.trim()) throw new Error(unavailableMessage);
  const url = new URL(value);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Configured service URLs must be origins without credentials, paths, or queries.");
  }
  const loopback = url.protocol === "http:" && url.hostname === "127.0.0.1" && Boolean(url.port);
  const publicHost = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(url.hostname) &&
    !/^[\d.]+$/.test(url.hostname) && !/\.(?:localhost|local|internal)$/i.test(url.hostname);
  if (local ? !loopback : url.protocol !== "https:" || !publicHost || Boolean(url.port)) {
    throw new Error(local ? "Local service configuration is unavailable." : productionErrorMessage);
  }
  return url.origin;
}

export function resolveBackendServiceOrigins(options: {
  apiUrlValue: string | undefined;
  unavailableMessage: string;
  localModeForbiddenMessage: string;
  productionOriginMessage: string;
}) {
  const local = process.env.NEXT_PUBLIC_DATASET_LOCAL === "true";
  const allowLocalApiInDev = process.env.NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV === "true";
  if ((local || allowLocalApiInDev) && process.env.NODE_ENV === "production") {
    throw new Error(options.localModeForbiddenMessage);
  }
  const apiLocal = local || (allowLocalApiInDev && process.env.NODE_ENV === "development");
  return {
    apiUrl: configuredOrigin(
      options.apiUrlValue,
      apiLocal,
      options.unavailableMessage,
      options.productionOriginMessage,
    ),
    authUrl: configuredOrigin(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      local,
      options.unavailableMessage,
      options.productionOriginMessage,
    ),
  };
}

export function getDatasetConfig() {
  return resolveBackendServiceOrigins({
    apiUrlValue: process.env.NEXT_PUBLIC_DATASET_API_URL,
    unavailableMessage: "Dataset configuration is unavailable.",
    localModeForbiddenMessage: "Local dataset mode cannot be used in production.",
    productionOriginMessage: "Dataset production URLs must use public HTTPS origins.",
  });
}

export function developmentLoginEnabled() {
  if (process.env.NODE_ENV !== "development" || process.env.NEXT_PUBLIC_DATASET_LOCAL !== "true") return false;
  try { getDatasetConfig(); return true; } catch { return false; }
}

export function getDatasetConsent() {
  const version = process.env.NEXT_PUBLIC_DATASET_CONSENT_VERSION?.trim() ?? "";
  const text = process.env.NEXT_PUBLIC_DATASET_CONSENT_TEXT?.trim() ?? "";
  return version && version.length <= 100 && text ? { version, text } : null;
}
