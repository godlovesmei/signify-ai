import { createClient } from "@/utils/supabase/client";
import { readSequence, type SequenceTimeline } from "./sequence";
import { getDatasetConfig } from "./config";
import { getSupabaseConfig } from "@/utils/supabase/config";
import { CONTRIBUTIONS_PAGE_SIZE } from "./types";
import type {
  CollectionFilters, DatasetAccess, Contribution, ContributionCollectionPage,
  ContributionSummary, DatasetExportCreateResult, DatasetExportPage, DatasetLabel,
  ExportListFilters, PreprocessingRetryResult, PreprocessingStatusValue, PreprocessingSummary,
  ProposedLabelUpdateInput, ProposedLabelUpdateResult, RawRetentionState,
  ReviewInfo, ReviewInput, ReviewResult, ReviewSlaSummary, UploadMetadata, UploadResult, VideoAccess, VideoPolicy,
} from "./types";

export interface DatasetErrorDetails { size_bytes?: number; max_size_bytes?: number; min_size_bytes?: number; max_items?: number }

export class DatasetApiError extends Error {
  constructor(public status: number, public code: string, public details?: DatasetErrorDetails) { super(code); this.name = "DatasetApiError"; }
}
async function accessToken() {
  const auth = createClient().auth;
  const { data, error } = await auth.getSession();
  let session = data.session;
  if (error || !session) throw new DatasetApiError(401, "authentication_required");
  if (!session.expires_at || session.expires_at <= Date.now() / 1000 + 15) {
    const refreshed = await auth.refreshSession();
    session = refreshed.data.session;
    if (refreshed.error || !session || !session.expires_at || session.expires_at <= Date.now() / 1000) {
      throw new DatasetApiError(401, "invalid_token");
    }
  }
  return session.access_token;
}
function apiUrl(path: string) {
  try { return getDatasetConfig().apiUrl + path; }
  catch { throw new DatasetApiError(503, "dataset_configuration_unavailable"); }
}
function errorCode(body: unknown): string {
  if (typeof body === "object" && body && "error" in body) {
    const error = body.error;
    if (typeof error === "object" && error && "code" in error && typeof error.code === "string" &&
        /^[a-z_]{1,80}$/.test(error.code)) return error.code;
  }
  return "request_failed";
}
function errorDetails(body: unknown): DatasetErrorDetails | undefined {
  if (!body || typeof body !== "object" || !("error" in body) || !body.error || typeof body.error !== "object" ||
      !("details" in body.error) || !body.error.details || typeof body.error.details !== "object") return undefined;
  const details: DatasetErrorDetails = {};
  for (const key of ["size_bytes", "max_size_bytes", "min_size_bytes", "max_items"] as const) {
    const value = key in body.error.details ? (body.error.details as Record<string, unknown>)[key] : undefined;
    const min = key === "max_size_bytes" || key === "max_items" ? 1 : 0;
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= min) details[key] = value;
  }
  return details;
}
async function request<T>(path: string, signal?: AbortSignal, method = "GET", payload?: unknown, extraHeaders: Record<string, string> = {}): Promise<T> {
  const url = apiUrl(path);
  const token = await accessToken();
  const response = await fetch(url, {
    method, headers: { ...extraHeaders, Authorization: "Bearer " + token, ...(payload === undefined ? {} : { "Content-Type": "application/json" }) },
    body: payload === undefined ? undefined : JSON.stringify(payload),
    signal, cache: "no-store", redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
  }).catch(error => {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new DatasetApiError(0, "network_error");
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new DatasetApiError(response.status, errorCode(body), errorDetails(body));
  return body as T;
}
export const datasetApi = {
  sequence: async (id: string, signal: AbortSignal, onTimeline: (value: SequenceTimeline) => void, onFrame: (frame: Blob) => void) => {
    const token = await accessToken();
    const response = await fetch(apiUrl("/api/v1/contributions/" + encodeURIComponent(id) + "/sequence"), {
      headers: { Authorization: "Bearer " + token }, signal, cache: "no-store",
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new DatasetApiError(response.status, errorCode(await response.json().catch(() => null)));
    if (!response.body) throw new DatasetApiError(422, "sequence_unavailable");
    await readSequence(response.body, onTimeline, onFrame);
  },
  playback: async (id: string, signal?: AbortSignal, options?: { compat?: boolean }): Promise<Blob> => {
    const token = await accessToken();
    const query = options?.compat ? '?compat=1' : '';
    const response = await fetch(apiUrl('/api/v1/contributions/' + encodeURIComponent(id) + '/video' + query), {
      headers: { Authorization: 'Bearer ' + token }, signal, cache: 'no-store',
      redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
    }).catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new DatasetApiError(0, 'network_error');
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new DatasetApiError(response.status, errorCode(body));
    }
    const rawBlob = await response.blob();
    const headerMime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const blobMime = (rawBlob.type || '').split(';')[0].trim().toLowerCase();
    const mime = headerMime || blobMime;
    if (!rawBlob.size || !['video/webm', 'video/mp4'].includes(mime)) {
      throw new DatasetApiError(422, 'video_preview_failed');
    }
    return rawBlob.type === mime ? rawBlob : new Blob([rawBlob], { type: mime });
  },
  access: (signal?: AbortSignal) => request<DatasetAccess>("/api/v1/dataset/access", signal),

  reviewSummary: (signal?: AbortSignal) => request<ContributionSummary>("/api/v1/dataset/review-summary", signal),
  reviewSlaSummary: (signal?: AbortSignal) => request<ReviewSlaSummary>("/api/v1/dataset/review-sla-summary", signal),
  reviewInfo: (signal?: AbortSignal) => request<ReviewInfo>("/api/v1/dataset/review-info", signal),
  reviewQueue: (offset = 0, signal?: AbortSignal, q = "", status: Contribution['status'] | 'ALL' = 'PENDING') => {
    const params = new URLSearchParams({ limit: String(CONTRIBUTIONS_PAGE_SIZE), offset: String(offset) });
    if (q.trim()) params.set("q", q.trim());
    params.set('status', status);
    return request<ContributionCollectionPage>("/api/v1/dataset/review-queue?" + params, signal);
  },
  review: (id: string, input: ReviewInput, signal?: AbortSignal) => request<ReviewResult>(
    "/api/v1/dataset/reviews/" + encodeURIComponent(id), signal, "POST", input),
  preprocessingSummary: (signal?: AbortSignal) => request<PreprocessingSummary>("/api/v1/dataset/preprocessing/summary", signal),
  preprocessingList: (
    offset = 0,
    signal?: AbortSignal,
    filters: { status?: PreprocessingStatusValue; retention?: RawRetentionState; q?: string; limit?: number } = {},
  ) => {
    const params = new URLSearchParams({
      limit: String(filters.limit ?? CONTRIBUTIONS_PAGE_SIZE),
      offset: String(offset),
    });
    if (filters.status) params.set("status", filters.status);
    if (filters.retention) params.set("retention", filters.retention);
    if (filters.q?.trim()) params.set("q", filters.q.trim());
    return request<ContributionCollectionPage>("/api/v1/dataset/preprocessing?" + params, signal);
  },
  retryPreprocessing: (id: string, signal?: AbortSignal) => request<PreprocessingRetryResult>(
    "/api/v1/dataset/preprocessing/" + encodeURIComponent(id) + "/retry", signal, "POST"),
  createExport: (contributionIds: string[], purgeRawOnVerify = true, signal?: AbortSignal) =>
    request<DatasetExportCreateResult>("/api/v1/dataset-exports", signal, "POST", {
      contribution_ids: contributionIds,
      purge_raw_on_verify: purgeRawOnVerify,
    }),
  listExports: (offset = 0, signal?: AbortSignal, filters: ExportListFilters = {}) => {
    const params = new URLSearchParams({ limit: String(CONTRIBUTIONS_PAGE_SIZE), offset: String(offset) });
    if (filters.sort) params.set("sort", filters.sort);
    if (filters.dateFrom) params.set("date_from", filters.dateFrom);
    if (filters.dateTo) params.set("date_to", filters.dateTo);
    if (filters.dateFrom || filters.dateTo) {
      params.set("tz_offset_minutes", String(-new Date().getTimezoneOffset()));
    }
    return request<DatasetExportPage>("/api/v1/dataset-exports?" + params, signal);
  },
  downloadExport: async (id: string, signal?: AbortSignal): Promise<{ blob: Blob; filename: string }> => {
    const token = await accessToken();
    const response = await fetch(apiUrl("/api/v1/dataset-exports/" + encodeURIComponent(id) + "/download"), {
      headers: { Authorization: "Bearer " + token }, signal, cache: "no-store",
      redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
    }).catch(error => {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      throw new DatasetApiError(0, "network_error");
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new DatasetApiError(response.status, errorCode(body));
    }
    const blob = await response.blob();
    if (!blob.size) throw new DatasetApiError(422, "export_archive_empty");
    const disposition = response.headers.get("content-disposition") || "";
    const match = disposition.match(/filename="([A-Za-z0-9._-]+)"/);
    const filename = match ? match[1] : `signify-dataset-export-${id.slice(0, 8)}.zip`;
    return { blob, filename };
  },
  policy: (signal?: AbortSignal) => request<VideoPolicy>("/api/v1/dataset/video-policy", signal),
  labels: (signal?: AbortSignal) => request<{items: DatasetLabel[]}>("/api/v1/dataset/labels", signal),
  list: (offset = 0, signal?: AbortSignal, filters: CollectionFilters = {}) => {
    const params = new URLSearchParams({ limit: String(CONTRIBUTIONS_PAGE_SIZE), offset: String(offset) });
    if (filters.status) params.set("status", filters.status);
    if (filters.q?.trim()) params.set("q", filters.q.trim());
    if (filters.sort) params.set("sort", filters.sort);
    if (filters.dateFrom) params.set("date_from", filters.dateFrom);
    if (filters.dateTo) params.set("date_to", filters.dateTo);
    if (filters.dateFrom || filters.dateTo) {
      params.set("tz_offset_minutes", String(-new Date().getTimezoneOffset()));
    }
    return request<ContributionCollectionPage>("/api/v1/contributions?" + params, signal);
  },
  summary: (signal?: AbortSignal) => request<ContributionSummary>("/api/v1/contributions/summary", signal),
  detail: (id: string, signal?: AbortSignal) => request<Contribution>("/api/v1/contributions/" + encodeURIComponent(id), signal),
  updateProposedLabel: (id: string, input: ProposedLabelUpdateInput, signal?: AbortSignal) =>
    request<ProposedLabelUpdateResult>("/api/v1/contributions/" + encodeURIComponent(id) + "/proposed-label", signal, "POST", input),
  video: (id: string, signal?: AbortSignal) => request<VideoAccess>("/api/v1/contributions/" + encodeURIComponent(id) + "/video-access", signal, "POST"),
};

type DirectUploadTicket = { upload_url: string; receipt: string } | UploadResult;

async function uploadDirect(
  video: Blob, metadata: UploadMetadata, key: string, onProgress: (value: number) => void, signal?: AbortSignal,
): Promise<UploadResult> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if (!video.size) throw new DatasetApiError(422, "empty_video");
  const digest = await crypto.subtle.digest("SHA-256", await video.arrayBuffer());
  const sourceSha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  const mimeType = video.type.split(";")[0].trim();
  const ticket = await request<DirectUploadTicket>("/api/v1/contribution-uploads", signal, "POST", {
    metadata, source_sha256: sourceSha256, size_bytes: video.size, mime_type: mimeType,
  }, { "Idempotency-Key": key });
  if ("contribution" in ticket) {
    onProgress(100);
    return ticket;
  }
  const { url: supabaseUrl, publishableKey } = getSupabaseConfig();
  const signedUrl = new URL(ticket.upload_url);
  if (signedUrl.origin !== new URL(supabaseUrl).origin || signedUrl.username || signedUrl.password ||
      !signedUrl.pathname.startsWith("/storage/v1/object/upload/sign/dataset-contribution-videos/") ||
      !signedUrl.searchParams.get("token") || signedUrl.hash) {
    throw new DatasetApiError(503, "invalid_upload_destination");
  }
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const finish = () => signal?.removeEventListener("abort", abort);
    xhr.open("PUT", signedUrl.toString());
    xhr.withCredentials = false;
    xhr.timeout = 120000;
    xhr.setRequestHeader("apikey", publishableKey);
    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.min(95, Math.round(event.loaded / event.total * 95)));
    };
    xhr.onload = () => {
      finish();
      let duplicate = false;
      try {
        const body = JSON.parse(xhr.responseText);
        duplicate = body?.error === "Duplicate" || String(body?.statusCode) === "409";
      } catch { /* An empty successful upload response is valid. */ }
      if ((xhr.status >= 200 && xhr.status < 300) || xhr.status === 409 || (xhr.status === 400 && duplicate)) resolve();
      else reject(new DatasetApiError(xhr.status, "storage_upload_failed"));
    };
    xhr.onerror = () => { finish(); reject(new DatasetApiError(0, "network_error")); };
    xhr.ontimeout = () => { finish(); reject(new DatasetApiError(503, "upload_commit_unknown")); };
    xhr.onabort = () => { finish(); reject(new DOMException("Aborted", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(video);
  });
  const result = await request<UploadResult>("/api/v1/contribution-uploads/complete", signal, "POST", {
    receipt: ticket.receipt,
  });
  onProgress(100);
  return result;
}

export async function uploadContribution(
  video: Blob, metadata: UploadMetadata, key: string, onProgress: (value: number) => void, signal?: AbortSignal,
): Promise<UploadResult> {
  if (process.env.NODE_ENV === "production" || getDatasetConfig().apiUrl === "") {
    return uploadDirect(video, metadata, key, onProgress, signal);
  }
  const url = apiUrl("/api/v1/contributions");
  const token = await accessToken();
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const finish = () => signal?.removeEventListener("abort", abort);
    const abort = () => xhr.abort();
    xhr.open("POST", url);
    xhr.withCredentials = false;
    xhr.timeout = 120000;
    xhr.setRequestHeader("Authorization", "Bearer " + token);
    xhr.setRequestHeader("Idempotency-Key", key);
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) onProgress(Math.min(100, Math.round(event.loaded / event.total * 100)));
    };
    xhr.onload = () => {
      finish();
      let body: unknown;
      try { body = JSON.parse(xhr.responseText); } catch { body = null; }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as UploadResult);
      else reject(new DatasetApiError(xhr.status, errorCode(body), errorDetails(body)));
    };
    xhr.onerror = () => { finish(); reject(new DatasetApiError(0, "network_error")); };
    xhr.ontimeout = () => { finish(); reject(new DatasetApiError(503, "upload_commit_unknown")); };
    xhr.onabort = () => { finish(); reject(new DOMException("Aborted", "AbortError")); };
    signal?.addEventListener("abort", abort, { once: true });
    const form = new FormData();
    form.append("file", video, "contribution");
    form.append("metadata", JSON.stringify(metadata));
    // Keep the browser's multipart boundary; do not set Content-Type manually.
    xhr.send(form);
  });
}
export function datasetErrorKey(error: unknown) {
  if (!(error instanceof DatasetApiError)) return "network";
  if (error.status === 401) return "unauthorized";
  if (error.status === 403) return "forbidden";
  if (error.status === 404) return "notFound";
  if (error.status === 409) {
    if (error.code === "export_not_ready") return "exportNotReady";
    if (error.code === "contribution_not_editable") return "contributionNotEditable";
    if (error.code === "raw_video_already_purged") return "rawPurged";
    return "conflict";
  }
  if (error.status === 410) return "rawPurged";
  if (error.status === 413) return "tooLarge";
  if (error.status === 422) {
    if (error.code === "empty_video") return "emptyVideo";
    if (error.code === "video_too_small") return "tooSmall";
    if (error.code === "invalid_review") return "invalidInput";
    if (error.code === "invalid_proposed_label") return "invalidProposedLabel";
    if (error.code === "invalid_date_range") return "invalidDateRange";
    if (error.code === "invalid_export_request") return "invalidExport";
    if (["export_archive_empty", "export_archive_too_large", "export_archive_corrupt", "export_archive_invalid", "export_items_invalid"].includes(error.code)) {
      return "exportArchiveInvalid";
    }
    if (error.code === "invalid_curator_assignment") return "curatorAssignment";
    if (error.code === "duration_not_allowed") return "duration";
    if (error.code === "resolution_not_allowed") return "resolution";
    if (error.code === "container_not_allowed") return "format";
    if (error.code === "frozen_video") return "frozenVideo";
    if (["invalid_video", "video_metadata_incomplete"].includes(error.code)) return "invalidVideo";
    return "invalid";
  }
  if (error.status === 429) return "capacity";
  if (error.status === 503) return "unavailable";
  return "network";
}
