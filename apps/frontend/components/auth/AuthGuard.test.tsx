import { render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AuthGuard from "./AuthGuard";
import messages from "@/messages/en.json";

const { getUser, onAuthStateChange, routerMock } = vi.hoisted(() => ({
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  routerMock: { replace: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
  usePathname: () => "/words",
}));

vi.mock("@/utils/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getUser,
      onAuthStateChange,
    },
  }),
}));

describe("AuthGuard", () => {
  beforeEach(() => {
    getUser.mockReset().mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });
    onAuthStateChange.mockReset().mockReturnValue({
      data: { subscription: { unsubscribe: vi.fn() } },
    });
  });

  it("short-circuits nested AuthGuard wrappers without re-fetching getUser", async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <AuthGuard>
          <AuthGuard>
            <div>Protected workspace route</div>
          </AuthGuard>
        </AuthGuard>
      </NextIntlClientProvider>,
    );

    await waitFor(() =>
      expect(screen.getByText("Protected workspace route")).toBeInTheDocument(),
    );
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(onAuthStateChange).toHaveBeenCalledTimes(1);
  });
});
