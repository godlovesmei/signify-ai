import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import messages from "@/messages/en.json";
import DateRangePicker, { isValidIsoDate } from "./DateRangePicker";

function renderPicker(props: {
  dateFrom?: string;
  dateTo?: string;
  onChange?: (range: { dateFrom: string; dateTo: string }) => void;
}) {
  const onChange = props.onChange ?? vi.fn();
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <DateRangePicker
        dateFrom={props.dateFrom ?? ""}
        dateTo={props.dateTo ?? ""}
        onChange={onChange}
      />
    </NextIntlClientProvider>,
  );
  return { ...view, onChange };
}

describe("DateRangePicker mini calendar", () => {
  it("validates calendar ISO dates strictly", () => {
    expect(isValidIsoDate("2026-12-16")).toBe(true);
    expect(isValidIsoDate("2026-02-29")).toBe(false);
    expect(isValidIsoDate("2024-02-29")).toBe(true);
    expect(isValidIsoDate("invalid")).toBe(false);
  });

  it("opens mini calendar, selects a from-to range, auto-swaps reversed clicks, and closes on Escape", () => {
    const { onChange } = renderPicker({ dateFrom: "2026-12-01", dateTo: "2026-12-02" });
    const trigger = screen.getByRole("button", { name: "Date filter" });
    fireEvent.click(trigger);

    const dialog = screen.getByRole("dialog", { name: "Date filter" });
    expect(within(dialog).getByText("December 2026")).toBeInTheDocument();

    // Reverse click: click 16 first, then 10 -> auto-swaps to 10..16
    fireEvent.click(within(dialog).getByRole("button", { name: "December 16, 2026" }));
    expect(within(dialog).getByText(/Pick an end date/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "December 10, 2026" }));

    expect(onChange).toHaveBeenCalledWith({ dateFrom: "2026-12-10", dateTo: "2026-12-16" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Reopen and press Escape -> closes and restores focus to trigger
    fireEvent.click(trigger);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("supports month navigation, open-ended Apply, and inline Clear", () => {
    const { onChange } = renderPicker({ dateFrom: "2026-12-15", dateTo: "2026-12-16" });

    // Inline clear button
    fireEvent.click(screen.getByRole("button", { name: "Clear dates" }));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: "", dateTo: "" });

    // Open, navigate to November 2026, select a single start date, click Apply
    fireEvent.click(screen.getByRole("button", { name: "Date filter" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Previous month" }));
    expect(within(dialog).getByText("November 2026")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "November 20, 2026" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: "2026-11-20", dateTo: "" });
  });
});
