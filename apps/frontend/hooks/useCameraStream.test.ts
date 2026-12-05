import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyCameraError, useCameraStream } from "./useCameraStream";

describe("useCameraStream", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens, flips, and stops media streams and classifies camera errors", async () => {
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopTrack }],
    });
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: {
        getUserMedia,
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: "videoinput", deviceId: "cam-a", label: "Cam A" },
          { kind: "videoinput", deviceId: "cam-b", label: "Cam B" },
        ]),
      },
    });

    const { result } = renderHook(() => useCameraStream());
    await act(async () => {
      await result.current.openStream();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);

    let nextFacing: string = "";
    act(() => {
      nextFacing = result.current.nextFacingMode();
    });
    expect(nextFacing).toBe("environment");
    expect(result.current.isMirrored).toBe(false);

    act(() => {
      result.current.stopStream();
    });
    expect(stopTrack).toHaveBeenCalledTimes(1);

    expect(classifyCameraError({ name: "NotAllowedError" })).toBe("error-permission");
    expect(classifyCameraError({ name: "NotFoundError" })).toBe("error-device");
  });
});
