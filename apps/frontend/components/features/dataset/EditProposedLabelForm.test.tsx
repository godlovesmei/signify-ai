import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import { CONTRIBUTION, LABEL } from "@/tests/datasetFixtures";
import { DatasetApiError } from "@/lib/dataset/api";
import EditProposedLabelForm from "./EditProposedLabelForm";

const api = vi.hoisted(() => ({ updateProposedLabel: vi.fn() }));
vi.mock("@/lib/dataset/api", async original => ({
  ...await original<typeof import("@/lib/dataset/api")>(),
  datasetApi: { updateProposedLabel: api.updateProposedLabel },
}));

const SECOND_LABEL = { id: "66666666-6666-4666-8666-666666666666", code: "dimana", display_name: "Dimana", description: null };
const ui = (contribution = CONTRIBUTION, onSaved = vi.fn()) => (
  <NextIntlClientProvider locale="en" messages={messages}>
    <EditProposedLabelForm contribution={contribution} labels={[LABEL, SECOND_LABEL]} onSaved={onSaved} />
  </NextIntlClientProvider>
);

beforeEach(() => {
  api.updateProposedLabel.mockReset();
});

describe("EditProposedLabelForm", () => {
  it("allows owner to switch a PENDING proposed word to another catalog label with revision lock", async () => {
    const onSaved = vi.fn();
    api.updateProposedLabel.mockResolvedValue({
      id: CONTRIBUTION.id,
      proposed_label_id: SECOND_LABEL.id,
      proposed_label_text: null,
      status: "PENDING",
      revision: 2,
    });
    render(ui(CONTRIBUTION, onSaved));

    fireEvent.click(screen.getByRole("button", { name: "Edit proposed word" }));
    const input = screen.getByLabelText("Update proposed word");
    expect(input).toHaveValue(LABEL.display_name);
    expect(screen.getByRole("button", { name: "Save word" })).toBeDisabled();

    fireEvent.change(input, { target: { value: "dimana" } });
    fireEvent.click(screen.getByRole("button", { name: "Save word" }));

    await waitFor(() =>
      expect(api.updateProposedLabel).toHaveBeenCalledWith(CONTRIBUTION.id, {
        expected_revision: CONTRIBUTION.revision,
        proposed_label_id: SECOND_LABEL.id,
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ proposed_label_id: SECOND_LABEL.id, revision: 2 }));
  });

  it("hides editor once contribution is APPROVED or REJECTED", () => {
    const { rerender } = render(ui({ ...CONTRIBUTION, status: "APPROVED" }));
    expect(screen.queryByRole("button", { name: "Edit proposed word" })).not.toBeInTheDocument();
    rerender(ui({ ...CONTRIBUTION, status: "REJECTED" }));
    expect(screen.queryByRole("button", { name: "Edit proposed word" })).not.toBeInTheDocument();
  });

  it("shows clear non-editable notice when curator reviewed concurrently (409)", async () => {
    api.updateProposedLabel.mockRejectedValueOnce(new DatasetApiError(409, "contribution_not_editable"));
    render(ui());
    fireEvent.click(screen.getByRole("button", { name: "Edit proposed word" }));
    fireEvent.change(screen.getByLabelText("Update proposed word"), { target: { value: "Dimana" } });
    fireEvent.click(screen.getByRole("button", { name: "Save word" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/still pending curator review/i);
  });
});
