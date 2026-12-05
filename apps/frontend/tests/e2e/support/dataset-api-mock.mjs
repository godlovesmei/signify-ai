import http from "node:http";

const port = Number(process.env.DATASET_MOCK_PORT ?? 54322);
const LOOPBACK_ORIGIN_RE = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;

const LABELS = [
  {
    id: "3fd9c15f-eded-4730-a1e1-5e6b4d664504",
    code: "terima_kasih",
    display_name: "Terima Kasih",
    description: "Fixture sintetis untuk audit antarmuka dataset BISINDO.",
  },
  {
    id: "4fd9c15f-eded-4730-a1e1-5e6b4d664505",
    code: "halo",
    display_name: "Halo",
    description: "Fixture sintetis untuk audit antarmuka dataset BISINDO.",
  },
  {
    id: "5fd9c15f-eded-4730-a1e1-5e6b4d664506",
    code: "tolong",
    display_name: "Tolong",
    description: "Fixture sintetis untuk audit antarmuka dataset BISINDO.",
  },
];

const POLICY = {
  id: "c8134698-bdf1-4b9d-8af7-6f1dc09cd53a",
  version: "synthetic-audit-v1",
  min_duration_ms: 3000,
  max_duration_ms: 7000,
  min_short_side_px: 360,
  max_long_side_px: 1920,
  max_size_bytes: 16 * 1024 * 1024,
  allowed_mime_types: ["video/webm", "video/mp4"],
};

const CONTRIBUTIONS = [
  {
    id: "bff6b03c-a794-431e-b974-a869727b0820",
    user_id: "11111111-1111-4111-8111-111111111111",
    proposed_label_id: LABELS[0].id,
    proposed_label_text: null,
    final_label_id: null,
    recognition_event_id: null,
    status: "PENDING",
    rejection_reason: null,
    revision: 1,
    size_bytes: 245760,
    duration_ms: 4200,
    width: 1280,
    height: 720,
    fps: 30,
    mime_type: "video/webm",
    container: "webm",
    codec: "vp8",
    source_sha256: "a".repeat(64),
    video_policy_id: POLICY.id,
    consent_version: "synthetic-audit-consent-v1",
    consented_at: "2026-11-03T01:00:00Z",
    created_at: "2026-11-03T01:00:00Z",
    updated_at: "2026-11-03T01:00:00Z",
  },
  {
    id: "cff6b03c-a794-431e-b974-a869727b0821",
    user_id: "11111111-1111-4111-8111-111111111111",
    proposed_label_id: LABELS[1].id,
    proposed_label_text: null,
    final_label_id: LABELS[1].id,
    recognition_event_id: null,
    status: "APPROVED",
    rejection_reason: null,
    revision: 2,
    size_bytes: 312400,
    duration_ms: 5100,
    width: 1280,
    height: 720,
    fps: 30,
    mime_type: "video/webm",
    container: "webm",
    codec: "vp8",
    source_sha256: "b".repeat(64),
    video_policy_id: POLICY.id,
    consent_version: "synthetic-audit-consent-v1",
    consented_at: "2026-11-02T09:15:00Z",
    created_at: "2026-11-02T09:15:00Z",
    updated_at: "2026-11-02T10:30:00Z",
  },
  {
    id: "dff6b03c-a794-431e-b974-a869727b0822",
    user_id: "11111111-1111-4111-8111-111111111111",
    proposed_label_id: null,
    proposed_label_text: "Selamat Pagi",
    final_label_id: null,
    recognition_event_id: null,
    status: "REJECTED",
    rejection_reason:
      "Pencahayaan terlalu gelap di area tangan; mohon rekam ulang dengan latar kontras.",
    revision: 2,
    size_bytes: 198400,
    duration_ms: 3600,
    width: 1280,
    height: 720,
    fps: 24,
    mime_type: "video/webm",
    container: "webm",
    codec: "vp8",
    source_sha256: "c".repeat(64),
    video_policy_id: POLICY.id,
    consent_version: "synthetic-audit-consent-v1",
    consented_at: "2026-11-01T14:20:00Z",
    created_at: "2026-11-01T14:20:00Z",
    updated_at: "2026-11-01T16:45:00Z",
  },
];

const CURATORS = [
  {
    user_id: "11111111-1111-4111-8111-111111111111",
    email: "qa@signify.local",
    display_name: "QA Signify",
    qualification_note: "Kurator sintetis untuk audit antarmuka.",
    granted_at: "2026-10-01T08:00:00Z",
    revoked_at: null,
  },
];

function corsHeaders(request, extra = {}) {
  const origin = request.headers.origin;
  const allowOrigin =
    typeof origin === "string" && LOOPBACK_ORIGIN_RE.test(origin)
      ? origin
      : "http://127.0.0.1:3101";

  return {
    "access-control-allow-origin": allowOrigin,
    "access-control-allow-headers": "authorization, content-type, idempotency-key",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "cross-origin-resource-policy": "cross-origin",
    "cache-control": "no-store",
    "content-type": "application/json",
    ...extra,
  };
}

function sendJson(request, response, status, body, extra = {}) {
  response.writeHead(status, corsHeaders(request, extra));
  response.end(JSON.stringify(body));
}

function hasBearerToken(request) {
  const header = request.headers.authorization;
  return typeof header === "string" && header.startsWith("Bearer ") && header.length > 16;
}

function summarize(items) {
  const counts = { total: items.length, PENDING: 0, APPROVED: 0, REJECTED: 0 };
  for (const item of items) {
    if (item.status in counts) counts[item.status] += 1;
  }
  return counts;
}

function filterItems(items, url) {
  const status = url.searchParams.get("status");
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 10)));
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0));

  const filtered = items.filter((item) => {
    if (status && status !== "ALL" && item.status !== status) return false;
    if (q) {
      const label = LABELS.find((l) => l.id === (item.final_label_id || item.proposed_label_id));
      const haystack = `${label?.display_name ?? ""} ${item.proposed_label_text ?? ""} ${item.id}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  const slice = filtered.slice(offset, offset + limit);
  const nextOffset = offset + slice.length < filtered.length ? offset + slice.length : null;
  return { items: slice, next_offset: nextOffset, total: filtered.length };
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);

  if (request.method === "OPTIONS") {
    response.writeHead(204, corsHeaders(request));
    response.end();
    return;
  }

  if (url.pathname === "/health") {
    sendJson(request, response, 200, { status: "ok" });
    return;
  }

  if (!hasBearerToken(request)) {
    sendJson(request, response, 401, { error: { code: "authentication_required" } });
    return;
  }

  if (url.pathname === "/api/v1/dataset/access" && request.method === "GET") {
    sendJson(request, response, 200, {
      is_admin: true,
      is_curator: true,
      review_available: true,
    });
    return;
  }

  if (url.pathname === "/api/v1/dataset/video-policy" && request.method === "GET") {
    sendJson(request, response, 200, POLICY);
    return;
  }

  if (url.pathname === "/api/v1/dataset/labels" && request.method === "GET") {
    sendJson(request, response, 200, { items: LABELS });
    return;
  }

  if (url.pathname === "/api/v1/dataset/review-info" && request.method === "GET") {
    sendJson(request, response, 200, {
      available: true,
      target_business_days: 3,
      can_review: true,
    });
    return;
  }

  if (url.pathname === "/api/v1/dataset/review-summary" && request.method === "GET") {
    sendJson(request, response, 200, summarize(CONTRIBUTIONS));
    return;
  }

  if (url.pathname === "/api/v1/dataset/review-queue" && request.method === "GET") {
    sendJson(request, response, 200, filterItems(CONTRIBUTIONS, url));
    return;
  }

  if (url.pathname === "/api/v1/dataset/curators" && request.method === "GET") {
    sendJson(request, response, 200, { items: CURATORS });
    return;
  }

  if (url.pathname === "/api/v1/contributions/summary" && request.method === "GET") {
    sendJson(request, response, 200, summarize(CONTRIBUTIONS));
    return;
  }

  if (url.pathname === "/api/v1/contributions" && request.method === "GET") {
    sendJson(request, response, 200, filterItems(CONTRIBUTIONS, url));
    return;
  }

  const detailMatch = /^\/api\/v1\/contributions\/([0-9a-f-]{36})$/i.exec(url.pathname);
  if (detailMatch && request.method === "GET") {
    const found = CONTRIBUTIONS.find((item) => item.id === detailMatch[1]);
    if (!found) {
      sendJson(request, response, 404, { error: { code: "contribution_not_found" } });
      return;
    }
    sendJson(request, response, 200, found);
    return;
  }

  const videoAccessMatch = /^\/api\/v1\/contributions\/([0-9a-f-]{36})\/video-access$/i.exec(
    url.pathname,
  );
  if (videoAccessMatch && request.method === "POST") {
    sendJson(request, response, 200, {
      url: `http://127.0.0.1:${port}/api/v1/contributions/${videoAccessMatch[1]}/video`,
      expires_in: 300,
    });
    return;
  }

  sendJson(request, response, 404, { error: { code: "not_found" } });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Dataset audit mock listening on http://127.0.0.1:${port}`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.closeAllConnections?.();
    server.close(() => process.exit(0));
  });
}
