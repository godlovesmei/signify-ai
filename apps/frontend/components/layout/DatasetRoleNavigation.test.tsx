import { render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "@/messages/en.json";
import DatasetRoleNavigation from "./DatasetRoleNavigation";
function show(curator: boolean) {
  render(<NextIntlClientProvider locale="en" messages={messages}><DatasetRoleNavigation pathname="/curator" access={{ is_curator: curator, review_available: curator }} /></NextIntlClientProvider>);
}
describe("curator navigation", () => {
  it("shows no privileged links for a regular account", () => {
    show(false); expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });
  it("adds curation and dataset export within the ordinary workspace", () => {
    show(true);
    expect(screen.getByRole("link", { name: "Video curation panel" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Preprocessing & dataset export" })).toHaveAttribute("href", "/curator/dataset");
    expect(screen.queryByRole("link", { name: "Curator access" })).not.toBeInTheDocument();
  });
});
