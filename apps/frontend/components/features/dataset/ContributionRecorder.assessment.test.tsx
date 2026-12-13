import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as navigation from "@/i18n/navigation";
import messages from "@/messages/en.json";
import { CONTRIBUTION, LABEL, POLICY } from "@/tests/datasetFixtures";
import ContributionRecorder from "./ContributionRecorder";
import type { ClipAnalysisOutcome } from "@/lib/dataset/assessmentRuntime";
import type { ClientAssessmentPayload, LiveReadinessCue } from "@/lib/dataset/assessmentTypes";

const mocks = vi.hoisted(() => ({
  policy: vi.fn(),
  labels: vi.fn(),
  upload: vi.fn(),
  reviewInfo: vi.fn(),
  push: vi.fn(),
}));

const camera = vi.hoisted(() => ({
  videoRef: { current: null },
  phase: "idle" as "idle" | "opening" | "ready" | "countdown" | "recording" | "preview",
  countdown: 3,
  elapsed: 0,
  canStop: false,
  recording: null as null | { blob: Blob; url: string; durationMs: number; width: number; height: number; mirrored: boolean },
  error: null,
  errorSizeBytes: null,
  facingMode: "user" as const,
  openCamera: vi.fn(),
  close: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  mirrored: false,
  setMirrored: vi.fn(),
}));

const assessState = vi.hoisted(() => ({
  recordingSessionId: "88000000-0000-4000-8000-000000000001",
  liveCue: null as LiveReadinessCue,
  analyzingPreview: false,
  assessment: null as ClientAssessmentPayload | null,
  isBlankDark: false,
  getResolvedOutcome: vi.fn<() => ClipAnalysisOutcome | null>(),
  awaitAssessment: vi.fn<() => Promise<ClipAnalysisOutcome>>(),
  resetSession: vi.fn(),
}));

vi.mock("@/lib/dataset/api", async (original) => ({
  ...(await original<typeof import("@/lib/dataset/api")>()),
  datasetApi: { policy: mocks.policy, labels: mocks.labels, reviewInfo: mocks.reviewInfo },
  uploadContribution: mocks.upload,
}));
vi.mock("@/hooks/useDatasetRecorder", () => ({ useDatasetRecorder: () => camera }));
vi.mock("@/hooks/useContributionAssessment", () => ({ useContributionAssessment: () => assessState }));

function ui() {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <ContributionRecorder />
    </NextIntlClientProvider>
  );
}

const SOFT_WARN_ASSESSMENT: ClientAssessmentPayload = {
  schema_version: "dataset.assessment.v1",
  analyzer_version: "browser-mp-0.10.21-v1",
  status: "measured",
  fallback_reason: null,
  frames_analyzed: 10,
  delegate: "GPU",
  distance: { bucket: "medium", shoulder_width_ratio: 0.44 },
  lighting: {
    bucket: "normal",
    subject_luma: 130,
    bg_subject_diff: 4,
    lr_asymmetry: 5,
    clipped_dark_pct: 0,
    clipped_bright_pct: 0,
  },
  orientation: { bucket: "front", yaw_deg_est: 1.2, relative_roll_deg: 0.5 },
  background: { bucket: "plain", edge_density: 0.04, fg_bg_contrast: 0.1 },
  visibility: { hand_ratio: 0.2, shoulder_ratio: 1, face_ratio: 1, edge_clipping_ratio: 0 },
  device: { category: "desktop", facing_mode: "user" },
  quality: { tier: "needs_review", flags: ["low_hand_visibility"] },
};

beforeEach(() => {
  mocks.push.mockReset();
  vi.spyOn(navigation, "useRouter").mockReturnValue({ ...navigation.useRouter(), push: mocks.push });
  window.history.replaceState({}, "", "/contributions/new");
  mocks.policy.mockReset().mockResolvedValue(POLICY);
  mocks.labels.mockReset().mockResolvedValue({ items: [LABEL] });
  mocks.upload.mockReset().mockResolvedValue({ contribution: CONTRIBUTION, replayed: false });
  mocks.reviewInfo.mockReset().mockResolvedValue({ available: false, target_business_days: null, can_review: false });

  camera.phase = "idle";
  camera.recording = null;
  assessState.liveCue = null;
  assessState.analyzingPreview = false;
  assessState.assessment = null;
  assessState.isBlankDark = false;
  assessState.getResolvedOutcome.mockReset().mockReturnValue(null);
  assessState.awaitAssessment.mockReset();

  vi.stubEnv("NEXT_PUBLIC_DATASET_CONSENT_VERSION", "dataset-consent-v2");
  vi.stubEnv("NEXT_PUBLIC_DATASET_CONSENT_TEXT", "Consent v2 test text.");
});

afterEach(() => vi.unstubAllEnvs());

describe("ContributionRecorder passive assessment UX & submit guard", () => {
  it("shows passive live cue during ready phase without blocking Start recording", async () => {
    camera.phase = "ready";
    assessState.liveCue = "centerFrame";
    render(ui());
    await screen.findByLabelText("Word to contribute");
    expect(screen.getByText("Center your shoulders and face in the frame")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start recording" })).toBeEnabled();
  });

  it("shows a soft warning for needs_review clips while allowing Submit anyway", async () => {
    camera.phase = "preview";
    camera.recording = {
      blob: new Blob(["video"], { type: "video/webm" }),
      url: "blob:soft-warn",
      durationMs: 4000,
      width: 1280,
      height: 720,
      mirrored: false,
    };
    assessState.assessment = SOFT_WARN_ASSESSMENT;
    assessState.getResolvedOutcome.mockReturnValue({
      assessment: SOFT_WARN_ASSESSMENT,
      isBlankDark: false,
    });

    render(ui());
    fireEvent.change(await screen.findByLabelText("Word to contribute"), { target: { value: "Halo" } });
    expect(screen.getByText(/Your hands or shoulders were hard to see/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox"));
    const submitBtn = screen.getByRole("button", { name: "Submit contribution" });
    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    expect(mocks.upload.mock.calls[0][1]).toEqual(
      expect.objectContaining({
        recording_session_id: assessState.recordingSessionId,
        client_assessment: SOFT_WARN_ASSESSMENT,
      }),
    );
  });

  it("awaits in-flight preview analysis on fast Submit and aborts upload if blank_dark_frame", async () => {
    let resolvePending!: (outcome: ClipAnalysisOutcome) => void;
    camera.phase = "preview";
    camera.recording = {
      blob: new Blob(["video"], { type: "video/webm" }),
      url: "blob:dark-race",
      durationMs: 4000,
      width: 1280,
      height: 720,
      mirrored: false,
    };
    assessState.analyzingPreview = true;
    assessState.getResolvedOutcome.mockReturnValue(null);
    assessState.awaitAssessment.mockImplementation(
      () =>
        new Promise<ClipAnalysisOutcome>((resolve) => {
          resolvePending = resolve;
        }),
    );

    render(ui());
    fireEvent.change(await screen.findByLabelText("Word to contribute"), { target: { value: "Halo" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Submit contribution" }));

    // Upload must wait for in-flight analysis
    expect(assessState.awaitAssessment).toHaveBeenCalledTimes(1);
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(await screen.findByText("Finalizing recording check…")).toBeInTheDocument();

    await act(async () => {
      resolvePending({
        assessment: {
          ...SOFT_WARN_ASSESSMENT,
          quality: { tier: "needs_review", flags: ["blank_dark_frame"] },
        },
        isBlankDark: true,
      });
      await Promise.resolve();
    });

    // Blank dark result aborts upload and displays dark alert
    expect(mocks.upload).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(/completely dark/i);
    expect(screen.getByRole("button", { name: "Submit contribution" })).toBeDisabled();
  });
});
