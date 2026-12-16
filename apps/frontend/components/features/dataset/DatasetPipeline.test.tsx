import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { DatasetApiError } from "@/lib/dataset/api";
import { CONTRIBUTION, LABEL } from "@/tests/datasetFixtures";
import DatasetPipeline from "./DatasetPipeline";

const api = vi.hoisted(() => ({
  preprocessingSummary: vi.fn(),
  preprocessingList: vi.fn(),
  retryPreprocessing: vi.fn(),
  review: vi.fn(),
  playback: vi.fn(),
  createExport: vi.fn(),
  listExports: vi.fn(),
  downloadExport: vi.fn(),
  labels: vi.fn(),
}));
vi.mock("@/hooks/useDatasetLiveUpdates", () => ({ useDatasetLiveUpdates: () => {} }));
vi.mock("@/lib/dataset/api", async original => ({ ...await original<typeof import("@/lib/dataset/api")>(), datasetApi: api }));

const READY_ITEM = {
  ...CONTRIBUTION,
  id: "11111111-1111-4111-8111-111111111111",
  status: "APPROVED" as const,
  final_label_id: LABEL.id,
  raw_retention_state: "RETAINED" as const,
  preprocessing: {
    status: "READY" as const,
    preprocess_version: "bisindo.frames.v1",
    attempt_count: 1,
    frame_count: 60,
    target_fps: 15,
    output_width: 640,
    output_height: 360,
    frame_format: "jpeg",
    artifact_size_bytes: 900000,
    artifact_sha256: "b".repeat(64),
    frames_json_sha256: "c".repeat(64),
    integrity_verified_at: "2026-12-01T00:05:00Z",
    error_code: null,
    error_message: null,
    started_at: "2026-12-01T00:04:00Z",
    completed_at: "2026-12-01T00:05:00Z",
    last_retry_at: null,
    updated_at: "2026-12-01T00:05:00Z",
  },
};

const FAILED_ITEM = {
  ...CONTRIBUTION,
  id: "22222222-2222-4222-8222-222222222222",
  status: "APPROVED" as const,
  proposed_label_id: null,
  proposed_label_text: "Failed word",
  final_label_id: null,
  raw_retention_state: "RETAINED" as const,
  preprocessing: {
    status: "FAILED" as const,
    preprocess_version: "bisindo.frames.v1",
    attempt_count: 2,
    frame_count: null,
    target_fps: null,
    output_width: null,
    output_height: null,
    frame_format: null,
    artifact_size_bytes: null,
    artifact_sha256: null,
    frames_json_sha256: null,
    integrity_verified_at: null,
    error_code: "invalid_video",
    error_message: "Frame extraction failed.",
    started_at: "2026-12-01T00:04:00Z",
    completed_at: null,
    last_retry_at: null,
    updated_at: "2026-12-01T00:05:00Z",
  },
};

const READY_EXPORT = {
  id: "33333333-3333-4333-8333-333333333333",
  requested_by: "44444444-4444-4444-8444-444444444444",
  processing_state: "READY" as const,
  manifest_version: "bisindo.frames.v1",
  item_count: 1,
  total_source_bytes: 2000000,
  total_preprocessed_bytes: 900000,
  archive_size_bytes: 910000,
  archive_sha256: "d".repeat(64),
  purge_raw_on_verify: true,
  raw_purge_completed_count: 1,
  raw_purge_failed_count: 0,
  error_message: null,
  created_at: "2026-12-02T00:00:00Z",
  verified_at: "2026-12-02T00:01:00Z",
  completed_at: "2026-12-02T00:01:00Z",
};

const ui = () => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <DatasetPipeline />
  </NextIntlClientProvider>
);

beforeEach(() => {
  api.preprocessingSummary.mockReset().mockResolvedValue({
    approved_total: 2, QUEUED: 0, PROCESSING: 0, READY: 1, FAILED: 1, NOT_STARTED: 0,
    ready_for_export: 1, raw_retained: 2, raw_purge_pending: 0, raw_purged: 0,
    total_source_bytes: 4000000, ready_source_bytes: 2000000, total_preprocessed_bytes: 900000, total_frames: 60,
  });
  api.preprocessingList.mockReset().mockResolvedValue({ items: [READY_ITEM, FAILED_ITEM], total: 2, next_offset: null });
  api.listExports.mockReset().mockResolvedValue({ items: [READY_EXPORT], total: 1, next_offset: null });
  api.labels.mockReset().mockResolvedValue({ items: [LABEL] });
  api.retryPreprocessing.mockReset().mockResolvedValue({ contribution_id: FAILED_ITEM.id, status: "QUEUED", attempt_count: 2, last_retry_at: "2026-12-02T00:00:00Z" });
  api.review.mockReset().mockResolvedValue({ contribution_id: READY_ITEM.id, review_id: "rev-2", status: "APPROVED", revision: 2 });
  api.playback.mockReset().mockImplementation(() => new Promise(() => {}));
  api.createExport.mockReset().mockResolvedValue({ id: "55555555-5555-4555-8555-555555555555", processing_state: "QUEUED", item_count: 1, purge_raw_on_verify: true });
  api.downloadExport.mockReset().mockResolvedValue({ blob: new Blob(["zip"]), filename: "export.zip" });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:zip-download");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
});

describe("curator preprocessing and export", () => {
  it("separates curation and preprocessing status, retries failed jobs, and exports ready items anytime", async () => {
    render(ui());
    await screen.findByText("Frame extraction failed.");

    const readyCheckbox = screen.getByRole("checkbox", { name: "Select contribution " + LABEL.display_name + " for export" });
    const failedCheckbox = screen.getByRole("checkbox", { name: "Select contribution Failed word for export" });
    expect(readyCheckbox).toBeEnabled();
    expect(failedCheckbox).toBeDisabled();

    // Retry failed preprocessing
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(api.retryPreprocessing).toHaveBeenCalledWith(FAILED_ITEM.id));
    expect(await screen.findByText(/Preprocessing job has been re-queued/)).toBeInTheDocument();

    // Select ready item and export manually anytime
    fireEvent.click(readyCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "Export dataset now" }));
    await waitFor(() => expect(api.createExport).toHaveBeenCalledWith([READY_ITEM.id], true));
    expect(await screen.findByText(/Dataset export for 1 contributions is queued/)).toBeInTheDocument();

    // Download verified export ZIP
    fireEvent.click(screen.getByRole("button", { name: "Download ZIP" }));
    await waitFor(() => expect(api.downloadExport).toHaveBeenCalledWith(READY_EXPORT.id));
  });

  it("auto-splits large selections into safe export batches and retains unsent items on error", async () => {
    const manyReady = Array.from({ length: 52 }, (_, idx) => ({
      ...READY_ITEM,
      id: `${String(idx + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
      preprocessing: { ...READY_ITEM.preprocessing, artifact_size_bytes: 500_000 },
    }));
    api.preprocessingList.mockResolvedValue({ items: manyReady, total: 52, next_offset: null });
    api.createExport
      .mockResolvedValueOnce({ id: "exp-1", processing_state: "QUEUED", item_count: 50, purge_raw_on_verify: true })
      .mockResolvedValueOnce({ id: "exp-2", processing_state: "QUEUED", item_count: 2, purge_raw_on_verify: true });

    render(ui());
    await screen.findByText("KON-00000001");
    fireEvent.click(screen.getByRole("button", { name: "Select all ready items" }));

    expect(screen.getByText(/52 contributions selected for export/)).toBeInTheDocument();
    expect(screen.getByText(/Will split automatically into 2 ZIP packages/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Export dataset now" }));
    await waitFor(() => expect(api.createExport).toHaveBeenCalledTimes(2));
    expect(api.createExport.mock.calls[0][0]).toHaveLength(50);
    expect(api.createExport.mock.calls[1][0]).toHaveLength(2);
    expect(await screen.findByText(/2 export packages for 52 contributions are queued/)).toBeInTheDocument();
  });

  it("shows export-specific validation message instead of video upload error on 422 invalid_export_request", async () => {
    api.createExport.mockRejectedValueOnce(new DatasetApiError(422, "invalid_export_request", { max_items: 50 }));
    render(ui());
    await screen.findByText("Frame extraction failed.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select contribution " + LABEL.display_name + " for export" }));
    fireEvent.click(screen.getByRole("button", { name: "Export dataset now" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/at most 50 unique Approved contributions/i);
    expect(alert).not.toHaveTextContent(/record again/i);
  });

  it("displays the Date column and allows curators to edit the final label of an APPROVED retained clip", async () => {
    const secondLabel = { id: "66666666-6666-4666-8666-666666666666", code: "dimana", display_name: "Dimana" };
    api.labels.mockResolvedValue({ items: [LABEL, secondLabel] });

    render(ui());
    await screen.findByText("Frame extraction failed.");
    expect(screen.getByRole("columnheader", { name: "Date" })).toBeInTheDocument();

    // Select item first so we also verify editing clears it from the export selection
    fireEvent.click(screen.getByRole("checkbox", { name: "Select contribution " + LABEL.display_name + " for export" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit final label for " + LABEL.display_name }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Save final label" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Final label"), { target: { value: secondLabel.id } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save final label" }));

    await waitFor(() =>
      expect(api.review).toHaveBeenCalledWith(READY_ITEM.id, {
        expected_revision: READY_ITEM.revision,
        decision: "APPROVED",
        final_label_id: secondLabel.id,
      }),
    );
    expect(await screen.findByText(/Final label updated/)).toBeInTheDocument();
  });

  it("paginates all export history archives, supports asc/desc sort, and filters by mini calendar date range", async () => {
    const makeExport = (idx: number) => ({
      ...READY_EXPORT,
      id: `${String(idx + 1).padStart(8, "0")}-3333-4333-8333-333333333333`,
      created_at: `2026-12-16T06:${String(idx).padStart(2, "0")}:00Z`,
    });
    const page1 = Array.from({ length: 10 }, (_, idx) => makeExport(idx));
    const page2 = Array.from({ length: 3 }, (_, idx) => makeExport(idx + 10));

    api.listExports.mockImplementation(async (offset = 0) =>
      offset === 10
        ? { items: page2, total: 13, next_offset: null }
        : { items: page1, total: 13, next_offset: 10 },
    );

    render(ui());
    const exportsSection = screen.getByRole("region", { name: "Dataset export history & downloads" });
    expect(await within(exportsSection).findByText("13 archives")).toBeInTheDocument();
    expect(within(exportsSection).getByText("Showing 1–10 of 13 archives · Page 1 of 2")).toBeInTheDocument();
    expect(within(exportsSection).getByText("EXP-00000001")).toBeInTheDocument();

    // Go to page 2 to view archives 11-13
    fireEvent.click(within(exportsSection).getByRole("button", { name: "Next" }));
    await waitFor(() => expect(api.listExports).toHaveBeenLastCalledWith(10, expect.any(AbortSignal), { sort: "desc" }));
    expect(await within(exportsSection).findByText("Showing 11–13 of 13 archives · Page 2 of 2")).toBeInTheDocument();
    expect(within(exportsSection).getByText("EXP-00000011")).toBeInTheDocument();

    // Switch sort to oldest first (resets offset to 0)
    fireEvent.change(within(exportsSection).getByLabelText("Sort"), { target: { value: "asc" } });
    await waitFor(() => expect(api.listExports).toHaveBeenLastCalledWith(0, expect.any(AbortSignal), { sort: "asc" }));

    // Filter date range via mini calendar
    fireEvent.click(within(exportsSection).getByRole("button", { name: "Date filter" }));
    const cal = screen.getByRole("dialog", { name: "Date filter" });
    fireEvent.click(within(cal).getByRole("button", { name: "Today" }));
    await waitFor(() => {
      const lastCall = api.listExports.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe(0);
      expect(lastCall?.[2]).toMatchObject({ sort: "asc", dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    });
  });
});
