import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import MobileBottomNav from "./MobileBottomNav";
import messages from "@/messages/id.json";

function renderMobileBottomNav(onSettingsClick = vi.fn(), path = "/recognize") {
  window.history.pushState({}, "", path);

  render(
    <NextIntlClientProvider locale="id" messages={messages}>
      <MobileBottomNav
        reserveSpace={false}
        onSettingsClick={onSettingsClick}
      />
    </NextIntlClientProvider>,
  );

  return onSettingsClick;
}

describe("MobileBottomNav", () => {
  it("renders 4 primary workspace links plus a More menu button instead of 9 cramped slots", () => {
    renderMobileBottomNav();

    const nav = screen.getByRole("navigation", { name: "Navigasi ruang kerja" });
    const links = nav.querySelectorAll("a");
    expect(links).toHaveLength(4);

    const moreButton = screen.getByRole("button", { name: "Lainnya" });
    expect(moreButton).toBeInTheDocument();
    expect(moreButton).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("opens overflow sheet containing Profile, History, Collection, Landing Page link, and Settings", () => {
    const onSettingsClick = renderMobileBottomNav();

    expect(screen.getByRole("link", { name: "Referensi" })).toHaveAttribute(
      "href",
      "/reference",
    );

    fireEvent.click(screen.getByRole("button", { name: "Lainnya" }));

    expect(screen.getByRole("link", { name: "Profil" })).toHaveAttribute(
      "href",
      "/profile",
    );
    expect(screen.getByRole("link", { name: "Riwayat" })).toHaveAttribute(
      "href",
      "/history",
    );
    expect(screen.getByRole("link", { name: "Koleksi Saya" })).toHaveAttribute(
      "href",
      "/contributions",
    );
    expect(screen.getByRole("link", { name: "Halaman Beranda" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("link", { name: "Buka beranda SignifyAI" })).toHaveAttribute(
      "href",
      "/",
    );

    fireEvent.click(screen.getByRole("button", { name: "Pengaturan" }));
    expect(onSettingsClick).toHaveBeenCalledTimes(1);
  });
});
