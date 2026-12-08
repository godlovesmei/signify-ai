import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { uploadContribution } from "./api";
import { CONTRIBUTION, LABEL } from "@/tests/datasetFixtures";

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }));
vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({ auth: { getSession } }),
}));
class DirectXHR {
  static sent: DirectXHR[] = [];
  static nextStatus = 200;
  headers: Record<string, string> = {};
  upload = { onprogress: null as null | ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) };
  status = 200; responseText = ""; method = ""; url = ""; body: unknown;
  onload = () => {}; onerror = () => {}; ontimeout = () => {}; onabort = () => {};
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(name: string, value: string) { this.headers[name] = value; }
  send(body: unknown) {
    this.body = body;
    this.status = DirectXHR.nextStatus;
    DirectXHR.sent.push(this);
    queueMicrotask(() => this.onload());
  }
  abort() { this.onabort(); }
}
const metadata = { proposed_label_id: LABEL.id, consent: true as const, consent_version: "dataset-consent-v1" };
const signedUrl = "https://project.supabase.co/storage/v1/object/upload/sign/dataset-contribution-videos/user/id/video?token=synthetic";
const video = () => new NodeBlob(["private-recording"], { type: "video/webm" }) as unknown as Blob;

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_DATASET_LOCAL", "false");
  vi.stubEnv("NEXT_PUBLIC_ALLOW_LOCAL_API_IN_DEV", "false");
  vi.stubEnv("NEXT_PUBLIC_DATASET_API_URL", undefined);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-public-key");
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("XMLHttpRequest", DirectXHR);
  getSession.mockResolvedValue({ data: { session: { access_token: "user-session", expires_at: 9999999999 } }, error: null });
  DirectXHR.sent = [];
  DirectXHR.nextStatus = 200;
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("Vercel direct video uploads", () => {
  it("sends only JSON to the same-origin API and video bytes directly to private Storage", async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ upload_url: signedUrl, receipt: "signed-receipt" }))
      .mockResolvedValueOnce(Response.json({ contribution: CONTRIBUTION, replayed: false }));
    vi.stubGlobal("fetch", fetcher);
    const blob = video();
    const progress = vi.fn();
    const result = await uploadContribution(blob, metadata, "idempotency-key-0001", progress);
    expect(result.contribution.id).toBe(CONTRIBUTION.id);
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
      "/api/v1/contribution-uploads", "/api/v1/contribution-uploads/complete",
    ]);
    const prepared = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(prepared).toMatchObject({ metadata, size_bytes: blob.size, mime_type: "video/webm" });
    expect(prepared.source_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(fetcher.mock.calls[0][1].headers).toMatchObject({ "Idempotency-Key": "idempotency-key-0001" });
    expect(DirectXHR.sent).toHaveLength(1);
    expect(DirectXHR.sent[0]).toMatchObject({ method: "PUT", url: signedUrl, body: blob });
    expect(DirectXHR.sent[0].headers.Authorization).toBeUndefined();
    expect(progress).toHaveBeenLastCalledWith(100);
  });
  it("recovers a completed upload without uploading the video again", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ contribution: CONTRIBUTION, replayed: true }));
    vi.stubGlobal("fetch", fetcher);
    expect((await uploadContribution(video(), metadata, "idempotency-key-0001", vi.fn())).replayed).toBe(true);
    expect(DirectXHR.sent).toHaveLength(0);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("rejects a signed upload destination outside the configured Supabase project", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      upload_url: signedUrl.replace("project.supabase.co", "untrusted.example"), receipt: "signed-receipt",
    })));
    await expect(uploadContribution(video(), metadata, "idempotency-key-0001", vi.fn()))
      .rejects.toMatchObject({ code: "invalid_upload_destination" });
    expect(DirectXHR.sent).toHaveLength(0);
  });
  it("finishes an immutable object retry instead of overwriting the original", async () => {
    DirectXHR.nextStatus = 409;
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json({ upload_url: signedUrl, receipt: "signed-receipt" }))
      .mockResolvedValueOnce(Response.json({ contribution: CONTRIBUTION, replayed: true }));
    vi.stubGlobal("fetch", fetcher);
    expect((await uploadContribution(video(), metadata, "idempotency-key-0001", vi.fn())).replayed).toBe(true);
    expect(DirectXHR.sent[0].headers["x-upsert"]).toBeUndefined();
  });
});
