import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useFullscreen } from "./useFullscreen";

describe("useFullscreen", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests and exits fullscreen and tracks document fullscreenchange", () => {
    const el = document.createElement("section");
    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    el.requestFullscreen = requestFullscreen;
    Object.defineProperty(document, "exitFullscreen", {
      configurable: true,
      value: exitFullscreen,
    });
    let currentEl: Element | null = null;
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => currentEl,
    });

    const ref = { current: el };
    const { result } = renderHook(() => useFullscreen(ref));
    expect(result.current.isFullscreen).toBe(false);

    act(() => {
      result.current.toggleFullscreen();
    });
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    currentEl = el;
    act(() => {
      document.dispatchEvent(new Event("fullscreenchange"));
    });
    expect(result.current.isFullscreen).toBe(true);

    act(() => {
      result.current.toggleFullscreen();
    });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });
});
