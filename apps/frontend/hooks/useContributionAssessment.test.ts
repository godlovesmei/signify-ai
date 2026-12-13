import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useContributionAssessment, type RecorderPhase } from "./useContributionAssessment";
import type {
  ClipAnalysisOutcome,
  ContributionAssessmentRuntime,
} from "@/lib/dataset/assessmentRuntime";
import { ASSESSMENT_ANALYZER_VERSION, ASSESSMENT_SCHEMA_VERSION } from "@/lib/dataset/assessmentTypes";

function makeFakeBitmap(): ImageBitmap {
  return {
    width: 320,
    height: 180,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}

function makeFakeVideo(): HTMLVideoElement {
  return {
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 4,
  } as unknown as HTMLVideoElement;
}

describe("useContributionAssessment", () => {
  const createdBitmaps: ImageBitmap[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    createdBitmaps.length = 0;
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        const bm = makeFakeBitmap();
        createdBitmaps.push(bm);
        return bm;
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps MediaPipe paused during recording, closes bitmaps on cancel, and awaits preview outcome", async () => {
    let resolveClip!: (outcome: ClipAnalysisOutcome) => void;
    const runtime: ContributionAssessmentRuntime = {
      status: "ready",
      fallbackReason: null,
      delegate: "GPU",
      ensureReady: vi.fn().mockResolvedValue(true),
      analyzeLive: vi.fn().mockResolvedValue({
        shouldersVisible: true,
        faceVisible: true,
        isBlankDark: false,
        detectMs: 20,
      }),
      analyzeClip: vi.fn(
        () =>
          new Promise<ClipAnalysisOutcome>((resolve) => {
            resolveClip = resolve;
          }),
      ),
      close: vi.fn(),
    };

    const videoRef = { current: makeFakeVideo() };
    const { result, rerender, unmount } = renderHook(
      ({ phase, key }: { phase: RecorderPhase; key: string | null }) =>
        useContributionAssessment(videoRef, phase, key, "user", {
          runtimeFactory: () => runtime,
          previewTimeoutMs: 3000,
          recordIntervalMs: 400,
        }),
      { initialProps: { phase: "recording" as RecorderPhase, key: null as string | null } },
    );

    // During recording: capture bitmaps without calling analyzeLive
    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(runtime.analyzeLive).not.toHaveBeenCalled();
    expect(createdBitmaps.length).toBeGreaterThanOrEqual(2);

    // Transition to preview: transfers bitmaps to analyzeClip
    rerender({ phase: "preview", key: "blob:clip-1" });
    await act(async () => {
      await Promise.resolve();
    });
    expect(runtime.analyzeClip).toHaveBeenCalledTimes(1);
    expect(result.current.analyzingPreview).toBe(true);
    expect(result.current.getResolvedOutcome()).toBeNull();

    // Fast Submit click awaits in-flight preview promise cleanly
    const awaitPromise = result.current.awaitAssessment();
    const expectedOutcome: ClipAnalysisOutcome = {
      assessment: {
        schema_version: ASSESSMENT_SCHEMA_VERSION,
        analyzer_version: ASSESSMENT_ANALYZER_VERSION,
        status: "measured",
        fallback_reason: null,
        frames_analyzed: 3,
        delegate: "GPU",
        distance: { bucket: "medium", shoulder_width_ratio: 0.45 },
        lighting: {
          bucket: "normal",
          subject_luma: 130,
          bg_subject_diff: 5,
          lr_asymmetry: 4,
          clipped_dark_pct: 0,
          clipped_bright_pct: 0,
        },
        orientation: { bucket: "front", yaw_deg_est: 0, relative_roll_deg: 0 },
        background: { bucket: "plain", edge_density: 0.03, fg_bg_contrast: 0.05 },
        visibility: { hand_ratio: 0.9, shoulder_ratio: 1, face_ratio: 1, edge_clipping_ratio: 0 },
        device: { category: "desktop", facing_mode: "user" },
        quality: { tier: "high", flags: [] },
      },
      isBlankDark: false,
    };

    await act(async () => {
      resolveClip(expectedOutcome);
      await Promise.resolve();
    });

    const settled = await awaitPromise;
    expect(settled.assessment.quality?.tier).toBe("high");
    expect(result.current.analyzingPreview).toBe(false);
    expect(result.current.getResolvedOutcome()?.assessment.quality?.tier).toBe("high");

    unmount();
    expect(runtime.close).toHaveBeenCalled();
  });

  it("handles first-time mobile cold start non-blockingly and falls back after 3s preview timeout", async () => {
    const runtime: ContributionAssessmentRuntime = {
      status: "loading",
      fallbackReason: null,
      delegate: "none",
      // Never resolves (simulates slow 3G model download)
      ensureReady: vi.fn(() => new Promise<boolean>(() => {})),
      analyzeLive: vi.fn(),
      analyzeClip: vi.fn(),
      close: vi.fn(),
    };

    const videoRef = { current: makeFakeVideo() };
    const { result, rerender } = renderHook(
      ({ phase, key }: { phase: RecorderPhase; key: string | null }) =>
        useContributionAssessment(videoRef, phase, key, "user", {
          runtimeFactory: () => runtime,
          previewTimeoutMs: 3000,
          recordIntervalMs: 400,
        }),
      { initialProps: { phase: "ready" as RecorderPhase, key: null as string | null } },
    );

    // User can immediately start recording while model is still downloading
    rerender({ phase: "recording", key: null });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(createdBitmaps.length).toBeGreaterThanOrEqual(1);

    // Transition to preview: waits at most 3000 ms then resolves cleanly as model_loading fallback
    rerender({ phase: "preview", key: "blob:clip-cold" });
    const pending = result.current.awaitAssessment();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });

    const outcome = await pending;
    expect(outcome.assessment.status).toBe("unavailable");
    expect(outcome.assessment.fallback_reason).toBe("model_loading");
    expect(outcome.assessment.quality).toBeNull();
    expect(outcome.isBlankDark).toBe(false);
  });

  it("closes all buffered bitmaps if recording is cancelled before preview", async () => {
    const runtime: ContributionAssessmentRuntime = {
      status: "ready",
      fallbackReason: null,
      delegate: "GPU",
      ensureReady: vi.fn().mockResolvedValue(true),
      analyzeLive: vi.fn(),
      analyzeClip: vi.fn(),
      close: vi.fn(),
    };
    const videoRef = { current: makeFakeVideo() };
    const { rerender } = renderHook(
      ({ phase }: { phase: RecorderPhase }) =>
        useContributionAssessment(videoRef, phase, null, "user", {
          runtimeFactory: () => runtime,
          recordIntervalMs: 400,
        }),
      { initialProps: { phase: "recording" as RecorderPhase } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(900);
    });
    expect(createdBitmaps.length).toBeGreaterThanOrEqual(2);

    // Cancel back to idle -> every buffered bitmap must be closed immediately
    rerender({ phase: "idle" });
    for (const bm of createdBitmaps) {
      expect(bm.close).toHaveBeenCalledTimes(1);
    }
  });

  it("defaults to a 5000 ms preview analysis timeout to accommodate slower mobile devices", async () => {
    const runtime: ContributionAssessmentRuntime = {
      status: "ready",
      fallbackReason: null,
      delegate: "CPU",
      ensureReady: vi.fn().mockResolvedValue(true),
      analyzeLive: vi.fn(),
      analyzeClip: vi.fn(() => new Promise<ClipAnalysisOutcome>(() => {})),
      close: vi.fn(),
    };
    const videoRef = { current: makeFakeVideo() };
    const { result, rerender } = renderHook(
      ({ phase, key }: { phase: RecorderPhase; key: string | null }) =>
        useContributionAssessment(videoRef, phase, key, "user", {
          runtimeFactory: () => runtime,
          recordIntervalMs: 400,
        }),
      { initialProps: { phase: "recording" as RecorderPhase, key: null as string | null } },
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    rerender({ phase: "preview", key: "blob:clip-mobile-cpu" });

    // At 3500 ms (beyond old 3000 ms cutoff), preview analysis must still be pending
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(result.current.analyzingPreview).toBe(true);
    expect(result.current.getResolvedOutcome()).toBeNull();

    // Past 5000 ms total, it falls back cleanly with preview_timeout
    const pending = result.current.awaitAssessment();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    const outcome = await pending;
    expect(outcome.assessment.status).toBe("unavailable");
    expect(outcome.assessment.fallback_reason).toBe("preview_timeout");
  });
});
