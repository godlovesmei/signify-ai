import { render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import AppSidebar from "./AppSidebar";
import messages from "@/messages/en.json";

const SIDEBAR_USER = {
  name: "Meiske Priskilla Sahertian",
  email: "meiskesahertian7@gmail.com",
  avatarUrl: null,
};

function renderSidebar(pathname = "/translate") {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <AppSidebar
        pathname={pathname}
        onSettingsClick={vi.fn()}
        onLogout={vi.fn()}
        user={SIDEBAR_USER}
      />
    </NextIntlClientProvider>
  );
}

describe("AppSidebar", () => {
  it("keeps the desktop nav order stable and marks the active workspace page", () => {
    renderSidebar("/recognize");

    const nav = screen.getByRole("navigation", {
      name: "Workspace navigation",
    });
    const links = within(nav).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "Recognition",
      "Practice",
      "History",
      "Reference",
      "Contributions",
      "My Collection",
    ]);
    expect(within(nav).queryByRole("link", { name: "Profile" })).not.toBeInTheDocument();

    const recognizeLink = within(nav).getByRole("link", { name: "Recognition" });
    expect(recognizeLink).toHaveAttribute("aria-current", "page");
    expect(recognizeLink).toHaveClass("text-cohere-body-muted");
    const activeBackground = recognizeLink.querySelector(".absolute.inset-0");
    expect(activeBackground).toHaveClass("z-0", "bg-cohere-stone/80");
    expect(activeBackground).not.toHaveClass("-z-10");

    // Brand logo links back to the public landing page.
    const homeLogoLink = screen.getByRole("link", {
      name: "Go to SignifyAI homepage",
    });
    expect(homeLogoLink).toHaveAttribute("href", "/");
  });

  it("uses the account row as the profile navigation target on desktop", () => {
    renderSidebar("/profile");

    const nav = screen.getByRole("navigation", {
      name: "Workspace navigation",
    });

    expect(within(nav).queryByRole("link", { name: "Profile" })).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Meiske Priskilla Sahertian/i })
    ).toHaveAttribute("aria-current", "page");
  });
});
