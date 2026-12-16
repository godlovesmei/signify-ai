import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { CONTRIBUTION, LABEL } from "@/tests/datasetFixtures";
import { DatasetApiError } from "@/lib/dataset/api";
import DatasetCuration from "./DatasetCuration";
const api = vi.hoisted(() => ({ reviewQueue: vi.fn(), review: vi.fn(), labels: vi.fn(), playback: vi.fn(), sequence: vi.fn(), reviewSummary: vi.fn() }));
const live = vi.hoisted(() => ({ refresh: null as null | (() => void) }));
vi.mock('@/hooks/useDatasetLiveUpdates', () => ({ useDatasetLiveUpdates: (refresh: () => void) => { live.refresh = refresh; } }));
vi.mock("@/lib/dataset/api", async original => ({ ...await original<typeof import("@/lib/dataset/api")>(), datasetApi: api }));
const ui = () => <NextIntlClientProvider locale="en" messages={messages}><DatasetCuration /></NextIntlClientProvider>;
beforeEach(() => {
  api.reviewQueue.mockReset().mockResolvedValue({ items: [CONTRIBUTION], next_offset: null, total: 1 });
  api.reviewSummary.mockReset().mockResolvedValue({ total: 17, PENDING: 10, APPROVED: 5, REJECTED: 2 });
  api.labels.mockReset().mockResolvedValue({ items: [LABEL] });
  api.review.mockReset().mockResolvedValue({ revision: 2, status: "REJECTED" });
  api.playback.mockReset().mockImplementation(() => new Promise(() => {}));
  api.sequence.mockReset().mockImplementation(() => new Promise(() => {}));
});
async function inspect() {
  fireEvent.click(await screen.findByRole("button", { name: "Inspect contribution " + LABEL.display_name }));
  return screen.findByRole("dialog");
}
describe("curator decisions", () => {
  it('updates an empty queue and summary when another account submits', async () => {
    api.reviewQueue.mockResolvedValue({ items: [], next_offset: null, total: 0 });
    api.reviewSummary.mockResolvedValue({ total: 0, PENDING: 0, APPROVED: 0, REJECTED: 0 });
    render(ui());
    await screen.findByText('No videos are pending review on this page.');
    api.reviewQueue.mockResolvedValue({ items: [CONTRIBUTION], next_offset: null, total: 1 });
    api.reviewSummary.mockResolvedValue({ total: 1, PENDING: 1, APPROVED: 0, REJECTED: 0 });
    await act(async () => live.refresh?.());
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Inspect contribution ' + LABEL.display_name })).toBeInTheDocument();
  });
  it('keeps the video dialog, draft notes and inspected revision when the queue changes', async () => {
    render(ui()); const dialog = await inspect();
    fireEvent.change(within(dialog).getByLabelText('Curation notes / rejection reason'), { target: { value: 'Draft review in progress' } });
    api.reviewQueue.mockResolvedValue({ items: [{ ...CONTRIBUTION, id: 'new-arrival', proposed_label_text: 'New arrival' }], next_offset: 10, total: 11 });
    api.reviewSummary.mockResolvedValue({ total: 18, PENDING: 11, APPROVED: 5, REJECTED: 2 });
    await act(async () => live.refresh?.());
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(within(dialog).getByLabelText('Curation notes / rejection reason')).toHaveValue('Draft review in progress');
    expect(api.playback).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm rejection' }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith(CONTRIBUTION.id, expect.objectContaining({ expected_revision: CONTRIBUTION.revision }), expect.any(AbortSignal)));
  });
  it('allows viewing previously reviewed videos without offering another decision', async () => {
    render(ui()); await screen.findByRole('table');
    api.reviewQueue.mockResolvedValue({ items: [{ ...CONTRIBUTION, status: 'APPROVED' }], next_offset: null, total: 1 });
    fireEvent.change(screen.getByLabelText('Filter contribution status'), { target: { value: 'ALL' } });
    await waitFor(() => expect(api.reviewQueue).toHaveBeenLastCalledWith(0, expect.any(AbortSignal), '', 'ALL'));
    const dialog = await inspect();
    expect(within(dialog).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(api.playback).toHaveBeenCalledWith(CONTRIBUTION.id, expect.any(AbortSignal));
  });
  it("shows real global counts and opens private playback only after Inspect", async () => {
    render(ui()); await screen.findByRole("table");
    expect(screen.getByText("10")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(api.playback).not.toHaveBeenCalled();
    const dialog = await inspect();
    expect(within(dialog).getByText("Passed")).toBeInTheDocument();
    expect(api.playback).toHaveBeenCalledWith(CONTRIBUTION.id, expect.any(AbortSignal));
  });
  it("blocks blank rejection reasons and sends the contributor-facing explanation", async () => {
    render(ui()); const dialog = await inspect();
    const reason = within(dialog).getByLabelText("Curation notes / rejection reason");
    expect(within(dialog).getByRole("button", { name: "Reject" })).toBeDisabled();
    fireEvent.change(reason, { target: { value: " \n " } });
    expect(within(dialog).getByRole("button", { name: "Reject" })).toBeDisabled();
    fireEvent.change(reason, { target: { value: " Keep both hands inside the frame. " } });
    api.reviewQueue.mockResolvedValue({ items: [], next_offset: null, total: 0 });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    expect(api.review).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("heading", { name: /Confirm rejection of.*Synthetic test label/ })).toHaveFocus();
    expect(within(dialog).getByText("Keep both hands inside the frame.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit reason" }));
    expect(within(dialog).getByLabelText("Curation notes / rejection reason")).toHaveFocus();
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm rejection" }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith(CONTRIBUTION.id,
      { expected_revision: CONTRIBUTION.revision, decision: "REJECTED", reason: "Keep both hands inside the frame." }, expect.any(AbortSignal)));
    expect(await screen.findByText(/Review decision saved/)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Review queue" })).toHaveFocus());
  });
  it("requires an explicit final label for approval", async () => {
    render(ui()); const dialog = await inspect();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Final label"), { target: { value: LABEL.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith(CONTRIBUTION.id,
      { expected_revision: CONTRIBUTION.revision, decision: "APPROVED", final_label_id: LABEL.id }, expect.any(AbortSignal)));
  });
  it("allows explicit new-word approval without requiring a pre-existing catalog label", async () => {
    api.reviewQueue.mockResolvedValue({ items: [{ ...CONTRIBUTION, proposed_label_text: "New word" }], next_offset: null, total: 1 });
    api.labels.mockResolvedValue({ items: [] });
    render(ui()); fireEvent.click(await screen.findByRole("button", { name: "Inspect contribution New word" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Final label"), { target: { value: "__new__" } });
    expect(within(dialog).getByLabelText("Word for the final label")).toHaveValue("New word");
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith(CONTRIBUTION.id,
      { expected_revision: CONTRIBUTION.revision, decision: "APPROVED", final_label_text: "New word" }, expect.any(AbortSignal)));
  });
  it.each([409, 503])("locks decisions after HTTP %i until refreshing the queue", async status => {
    api.review.mockRejectedValue(new DatasetApiError(status, "synthetic_failure"));
    render(ui()); const dialog = await inspect();
    fireEvent.change(within(dialog).getByLabelText("Curation notes / rejection reason"), { target: { value: "Gesture was cut off." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm rejection" }));
    expect(await within(dialog).findByText(/The decision outcome is uncertain/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Confirm rejection" })).toBeDisabled();
    expect(api.review).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Refresh queue" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(api.review).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["APPROVED", "No contributions have been approved yet."],
    ["REJECTED", "No contributions have been rejected yet."],
    ["ALL", "There are no contributions to review."],
  ])("describes an empty %s queue", async (status, message) => {
    api.reviewQueue.mockResolvedValue({ items: [], next_offset: null, total: 0 });
    render(ui());
    await screen.findByText("No videos are pending review on this page.");
    fireEvent.change(screen.getByLabelText("Filter contribution status"), { target: { value: status } });
    expect(await screen.findByText(message)).toBeInTheDocument();
  });
  it("does not expose review controls when the queue API refuses access", async () => {
    api.reviewQueue.mockRejectedValue(new DatasetApiError(403, "operation_forbidden"));
    render(ui()); expect(await screen.findByRole("alert")).toHaveTextContent("permission");
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
  it("shows a 7-day overdue indicator for pending items without blocking curator review", async () => {
    api.reviewQueue.mockResolvedValue({
      items: [{ ...CONTRIBUTION, status: "PENDING", is_review_overdue: true, review_overdue_days: 3 }],
      next_offset: null,
      total: 1,
    });
    render(ui());
    expect(await screen.findByText("Overdue 7d (+3d)")).toBeInTheDocument();
    const dialog = await inspect();
    expect(within(dialog).getByRole("button", { name: "Approve" })).toBeInTheDocument();
  });

  it("renders authoritative server media metrics and advisory client badges on PENDING clips", async () => {
    api.reviewQueue.mockResolvedValue({
      items: [{
        ...CONTRIBUTION,
        frame_count: 148,
        frame_orientation: "portrait",
        server_media_metrics: {
          analyzer_version: "ffmpeg-framecrc-v1",
          frame_drop_ratio: 0.02,
          pts_jitter_ms: 1.4,
          bitrate_kbps: 2150,
          aspect_ratio: 0.5625,
          unique_crc_ratio: 1,
        },
        client_assessment_status: "measured",
        distance_bucket: "medium",
        lighting_bucket: "low_light",
        orientation_bucket: "slight_left",
        background_bucket: "cluttered",
        device_category: "mobile",
        quality_tier: "challenging_usable",
        hand_visibility_ratio: 0.91,
        shoulder_visibility_ratio: 1,
      }],
      next_offset: null,
      total: 1,
    });
    render(ui());
    expect(await screen.findByText("Challenging — usable")).toBeInTheDocument();
    const dialog = await inspect();
    expect(within(dialog).getByText("Server media check (authoritative)")).toBeInTheDocument();
    expect(within(dialog).getByText("Portrait")).toBeInTheDocument();
    expect(within(dialog).getByText("2,150 kbps")).toBeInTheDocument();
    expect(within(dialog).getByText("Recording conditions (advisory · browser)")).toBeInTheDocument();
    expect(within(dialog).getByText("Low light")).toBeInTheDocument();
    expect(within(dialog).getByText("Slightly left")).toBeInTheDocument();
    expect(within(dialog).getByText("Cluttered")).toBeInTheDocument();
    expect(within(dialog).getByText("91%")).toBeInTheDocument();
  });

  it("shows a clean unavailable note when client analysis fell back", async () => {
    api.reviewQueue.mockResolvedValue({
      items: [{
        ...CONTRIBUTION,
        frame_count: 90,
        frame_orientation: "landscape",
        client_assessment_status: "unavailable",
        quality_tier: null,
      }],
      next_offset: null,
      total: 1,
    });
    render(ui());
    const dialog = await inspect();
    expect(within(dialog).getByText("Landscape")).toBeInTheDocument();
    expect(within(dialog).getByText("Auto-analysis unavailable for this recording.")).toBeInTheDocument();
  });

  it("shows the Date column and allows curators to edit the final label of an APPROVED retained clip", async () => {
    const secondLabel = { id: "66666666-6666-4666-8666-666666666666", code: "dimana", display_name: "Dimana" };
    api.labels.mockResolvedValue({ items: [LABEL, secondLabel] });
    api.reviewQueue.mockResolvedValue({
      items: [{ ...CONTRIBUTION, status: "APPROVED", revision: 2, final_label_id: LABEL.id, raw_retention_state: "RETAINED" }],
      next_offset: null,
      total: 1,
    });
    api.review.mockResolvedValue({ revision: 3, status: "APPROVED" });

    render(ui());
    await screen.findByRole("table");
    expect(screen.getByRole("columnheader", { name: "Date" })).toBeInTheDocument();

    const dialog = await inspect();
    expect(within(dialog).getByText("Submitted")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Edit final label" }));

    expect(within(dialog).getByRole("button", { name: "Save final label" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Final label"), { target: { value: secondLabel.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save final label" }));

    await waitFor(() =>
      expect(api.review).toHaveBeenCalledWith(
        CONTRIBUTION.id,
        { expected_revision: 2, decision: "APPROVED", final_label_id: secondLabel.id },
        expect.any(AbortSignal),
      ),
    );
  });

  it("disables final-label editing when raw video has already been purged", async () => {
    api.reviewQueue.mockResolvedValue({
      items: [{ ...CONTRIBUTION, status: "APPROVED", revision: 2, final_label_id: LABEL.id, raw_retention_state: "PURGED" }],
      next_offset: null,
      total: 1,
    });
    render(ui());
    const dialog = await inspect();
    expect(within(dialog).queryByRole("button", { name: "Edit final label" })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/raw video has been purged/i)).toBeInTheDocument();
  });
});
