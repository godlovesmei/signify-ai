import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDatasetRecorder } from "./useDatasetRecorder";
import { POLICY as BASE_POLICY } from "@/tests/datasetFixtures";
const POLICY = { ...BASE_POLICY, min_duration_ms: 3000, max_duration_ms: 7000 };
const stopTrack = vi.fn();
const media = { getTracks: () => [{ stop: stopTrack }],
  getVideoTracks: () => [{ getSettings: () => ({ width: 64, height: 48, frameRate: 20 }) }] } as unknown as MediaStream;
const getUserMedia = vi.fn();
class FakeRecorder {
  static latest: FakeRecorder;
  static isTypeSupported = vi.fn(() => true);
  state = "inactive"; mimeType = "video/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(readonly stream: MediaStream) { FakeRecorder.latest = this; }
  start() { this.state = "recording"; }
  stop() { this.state = "inactive"; this.ondataavailable?.({ data: new Blob(["test-video"]) }); this.onstop?.(); }
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("MediaRecorder", FakeRecorder);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
  getUserMedia.mockReset().mockResolvedValue(media); stopTrack.mockReset();
  FakeRecorder.isTypeSupported.mockReturnValue(true);
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:synthetic");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
describe("dataset recorder lifecycle", () => {
  it.each([["NotAllowedError", "denied"], ["NotFoundError", "missing"]])("handles %s", async (name, expected) => {
    getUserMedia.mockRejectedValue(new DOMException("synthetic", name));
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    expect(result.current.error).toBe(expected);
    expect(result.current.phase).toBe("idle");
  });
  it("blocks unsupported MIME without requesting camera access", async () => {
    FakeRecorder.isTypeSupported.mockReturnValue(false);
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    expect(result.current.error).toBe("format");
    expect(getUserMedia).not.toHaveBeenCalled();
  });
  it("uses policy-derived resolution and disables audio", async () => {
    const { result, unmount } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false, video: expect.objectContaining({
      width: { min: POLICY.min_short_side_px, max: POLICY.max_long_side_px },
    }) }));
    unmount(); expect(stopTrack).toHaveBeenCalled();
  });
  it("counts down, creates a preview, releases tracks, and revokes it on retake", async () => {
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    act(() => result.current.start());
    expect(result.current.countdown).toBe(3);
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.phase).toBe("recording");
    expect(FakeRecorder.latest.stream).toBe(media);
    act(() => vi.advanceTimersByTime(3500));
    act(() => result.current.stop());
    expect(result.current.phase).toBe("preview");
    expect(result.current.recording?.blob.size).toBeGreaterThan(0);
    expect(stopTrack).toHaveBeenCalled();
    await act(async () => result.current.openCamera());
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:synthetic");
    expect(result.current.recording).toBeNull();
  });
  it("stops a late permission grant after unmount", async () => {
    let resolve!: (value: MediaStream) => void;
    getUserMedia.mockReturnValue(new Promise<MediaStream>(done => { resolve = done; }));
    const { result, unmount } = renderHook(() => useDatasetRecorder(POLICY));
    let pending!: Promise<void>;
    act(() => { pending = result.current.openCamera(); });
    unmount();
    await act(async () => { resolve(media); await pending; });
    expect(stopTrack).toHaveBeenCalled();
  });
  it("cancels countdown and camera tracks on pagehide", async () => {
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    act(() => result.current.start());
    act(() => window.dispatchEvent(new Event("pagehide")));
    act(() => vi.advanceTimersByTime(5000));
    expect(stopTrack).toHaveBeenCalled();
    expect(result.current.recording).toBeNull();
  });
  it("does not request a camera without policy", async () => {
    const { result } = renderHook(() => useDatasetRecorder(null));
    await act(async () => result.current.openCamera());
    expect(getUserMedia).not.toHaveBeenCalled();
  });
});

describe("preview-only mirror orientation", () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  });
  async function ready() {
    const hook = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => hook.result.current.openCamera());
    const video = document.createElement("video");
    Object.defineProperties(video, {
      videoWidth: { value: 64 }, videoHeight: { value: 48 }, readyState: { value: 4 },
    });
    hook.result.current.videoRef.current = video;
    act(() => hook.result.current.setMirrored(true));
    return { ...hook, video };
  }
  it("keeps recorded bytes unmirrored even when mirror preview is enabled", async () => {
    const { result } = await ready();
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.phase).toBe("recording");
    expect(result.current.mirrored).toBe(true);
    expect(FakeRecorder.latest.stream).toBe(media);
    act(() => vi.advanceTimersByTime(3500));
    act(() => result.current.stop());
    expect(result.current.recording).toMatchObject({ mirrored: false, width: 64, height: 48 });
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
  it("locks the choice through countdown, recording, and review, and allows changing on retake", async () => {
    const { result } = await ready();
    act(() => { result.current.start(); result.current.setMirrored(false); });
    expect(result.current.mirrored).toBe(true);
    act(() => vi.advanceTimersByTime(3000));
    act(() => result.current.setMirrored(false));
    expect(result.current.mirrored).toBe(true);
    act(() => vi.advanceTimersByTime(3500));
    act(() => result.current.stop());
    act(() => result.current.setMirrored(false));
    expect(result.current.mirrored).toBe(true);
    await act(async () => result.current.openCamera());
    act(() => result.current.setMirrored(false));
    expect(result.current.mirrored).toBe(false);
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000));
    act(() => vi.advanceTimersByTime(3500));
    expect(FakeRecorder.latest.stream).toBe(media);
    act(() => result.current.stop());
    expect(result.current.recording?.mirrored).toBe(false);
  });
  it.each(["unmount", "pagehide", "error", "auto-stop"])("releases camera stream cleanly on %s", async ending => {
    const { result, unmount } = await ready();
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000));
    if (ending === "unmount") unmount();
    else if (ending === "pagehide") act(() => window.dispatchEvent(new Event("pagehide")));
    else if (ending === "error") act(() => FakeRecorder.latest.onerror?.());
    else act(() => vi.advanceTimersByTime(POLICY.max_duration_ms));
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
  it("cleans up camera stream when MediaRecorder cannot be created", async () => {
    const { result } = await ready();
    vi.stubGlobal("MediaRecorder", class extends FakeRecorder {
      constructor(stream: MediaStream) { super(stream); throw new Error("synthetic failure"); }
    });
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.error).toBe("recording");
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });
});

describe("recorder capability and policy limits", () => {
  it("refuses early stop even when called directly, and allows stopping at 3 seconds", async () => {
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.canStop).toBe(false);
    act(() => vi.advanceTimersByTime(2999));
    act(() => result.current.stop());
    expect(result.current.phase).toBe('recording');
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.canStop).toBe(true);
    act(() => result.current.stop());
    expect(result.current.phase).toBe('preview');
    expect(result.current.recording?.durationMs).toBe(3000);
  });
  it("handles browsers without MediaRecorder", async () => {
    vi.stubGlobal("MediaRecorder", undefined);
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    expect(result.current.error).toBe("unsupported");
    expect(getUserMedia).not.toHaveBeenCalled();
  });
  it("automatically stops within the policy range and releases the camera", async () => {
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000 + POLICY.max_duration_ms));
    expect(result.current.phase).toBe("preview");
    expect(result.current.recording!.durationMs).toBeLessThanOrEqual(POLICY.max_duration_ms);
    expect(stopTrack).toHaveBeenCalled();
  });

  it("preserves policy ideal recording dimensions on portrait mobile screens to avoid Android double-swap crop", async () => {
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
    try {
      const mobilePolicy = { ...POLICY, recording_width: 1280, recording_height: 720, recording_fps: 30 };
      const { result } = renderHook(() => useDatasetRecorder(mobilePolicy));
      await act(async () => result.current.openCamera());
      expect(getUserMedia).toHaveBeenCalledWith({
        audio: false,
        video: {
          facingMode: "user",
          width: { min: mobilePolicy.min_short_side_px, max: mobilePolicy.max_long_side_px, ideal: 1280 },
          height: { min: mobilePolicy.min_short_side_px, max: mobilePolicy.max_long_side_px, ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
    } finally {
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origHeight });
    }
  });

  it("retries once with relaxed constraints when Android camera throws OverconstrainedError", async () => {
    const mobilePolicy = { ...POLICY, recording_width: 1280, recording_height: 720, recording_fps: 30 };
    getUserMedia
      .mockRejectedValueOnce(new DOMException("overconstrained", "OverconstrainedError"))
      .mockResolvedValueOnce(media);
    const { result } = renderHook(() => useDatasetRecorder(mobilePolicy));
    await act(async () => result.current.openCamera());
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenNthCalledWith(2, {
      audio: false,
      video: expect.objectContaining({ facingMode: "user", frameRate: { ideal: 30 } }),
    });
    const secondVideo = getUserMedia.mock.calls[1][0].video;
    expect(secondVideo.width).not.toHaveProperty("min");
    expect(secondVideo.width).not.toHaveProperty("max");
    expect(result.current.phase).toBe("ready");
    expect(result.current.error).toBeNull();
  });

  it("reports constraints error when both strict and relaxed getUserMedia fail with OverconstrainedError", async () => {
    getUserMedia.mockRejectedValue(new DOMException("overconstrained", "OverconstrainedError"));
    const { result } = renderHook(() => useDatasetRecorder(POLICY));
    await act(async () => result.current.openCamera());
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(result.current.phase).toBe("idle");
    expect(result.current.error).toBe("constraints");
  });

  it("records actual errorSizeBytes when a clip falls below policy min_size_bytes", async () => {
    const minPolicy = { ...POLICY, min_size_bytes: 65536 };
    const { result } = renderHook(() => useDatasetRecorder(minPolicy));
    await act(async () => result.current.openCamera());
    act(() => result.current.start());
    act(() => vi.advanceTimersByTime(3000 + 3500));
    act(() => result.current.stop());
    expect(result.current.phase).toBe("idle");
    expect(result.current.error).toBe("tooSmall");
    expect(result.current.errorSizeBytes).toBe("test-video".length);
  });
});
