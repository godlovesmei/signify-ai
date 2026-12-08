import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import DatasetAccessGate from "./DatasetAccessGate";
const access = vi.hoisted(() => vi.fn());
vi.mock("@/lib/dataset/api", async original => ({ ...await original<typeof import("@/lib/dataset/api")>(), datasetApi: { access } }));
beforeEach(() => access.mockReset());
function show() {
  render(<NextIntlClientProvider locale="en" messages={messages}><DatasetAccessGate role="curator"><p>Protected controls</p></DatasetAccessGate></NextIntlClientProvider>);
}
describe("dataset curator gate", () => {
  it("denies controls to a regular user", async () => {
    access.mockResolvedValue({ is_curator: false, review_available: true }); show();
    expect(await screen.findByText("Restricted access")).toBeInTheDocument();
    expect(screen.queryByText("Protected controls")).not.toBeInTheDocument();
  });
  it("waits for authoritative permission before rendering controls", async () => {
    access.mockResolvedValue({ is_curator: true, review_available: true }); show();
    expect(screen.queryByText("Protected controls")).not.toBeInTheDocument();
    expect(await screen.findByText("Protected controls")).toBeInTheDocument();
  });
});
