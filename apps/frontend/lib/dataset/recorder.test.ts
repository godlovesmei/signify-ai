import { describe, expect, it } from "vitest";
import { POLICY } from "@/tests/datasetFixtures";
import { RECORDING_MIME_CANDIDATES, chooseRecordingMime } from "./recorder";

describe("chooseRecordingMime", () => {
  it("prioritizes H.264 720p30-capable MP4 profiles before VP8 and VP9 WebM", () => {
    expect(RECORDING_MIME_CANDIDATES).toEqual([
      "video/mp4;codecs=avc1.42E01F",
      "video/mp4;codecs=avc1.4D401F",
      "video/mp4;codecs=avc1",
      "video/mp4",
      "video/webm;codecs=vp8",
      "video/webm;codecs=vp9",
      "video/webm",
    ]);
    const policy = { ...POLICY, allowed_mime_types: ["video/webm", "video/mp4"] };
    expect(chooseRecordingMime(policy, () => true)).toBe("video/mp4;codecs=avc1.42E01F");
    expect(
      chooseRecordingMime(policy, mime => mime === "video/mp4;codecs=avc1.4D401F" || mime === "video/webm;codecs=vp9"),
    ).toBe("video/mp4;codecs=avc1.4D401F");
    expect(
      chooseRecordingMime(policy, mime => mime === "video/mp4;codecs=avc1" || mime === "video/webm;codecs=vp8"),
    ).toBe("video/mp4;codecs=avc1");
  });

  it("prefers VP8 over VP9 when MP4 recording is unavailable or disallowed by policy", () => {
    const bothAllowed = { ...POLICY, allowed_mime_types: ["video/webm", "video/mp4"] };
    expect(
      chooseRecordingMime(bothAllowed, mime => mime.startsWith("video/webm")),
    ).toBe("video/webm;codecs=vp8");

    const webmOnly = { ...POLICY, allowed_mime_types: ["video/webm"] };
    expect(chooseRecordingMime(webmOnly, () => true)).toBe("video/webm;codecs=vp8");
    expect(chooseRecordingMime(webmOnly, mime => mime === "video/webm;codecs=vp9")).toBe("video/webm;codecs=vp9");
  });

  it("returns null when no policy-allowed candidate is supported", () => {
    const mp4Only = { ...POLICY, allowed_mime_types: ["video/mp4"] };
    expect(chooseRecordingMime(mp4Only, mime => mime.startsWith("video/webm"))).toBeNull();
  });
});
