import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CameraPreferencesProvider,
  useCameraPreferences,
} from "./CameraPreferencesProvider";

function Harness() {
  const { devices, isMirrored, selectedDeviceId, setSelectedDeviceId, toggleMirrored } =
    useCameraPreferences();
  return (
    <div>
      <span data-testid="mirrored">{String(isMirrored)}</span>
      <span data-testid="device-count">{devices.length}</span>
      <span data-testid="selected-device">{selectedDeviceId}</span>
      <button type="button" onClick={toggleMirrored}>
        toggle
      </button>
      <button type="button" onClick={() => setSelectedDeviceId("cam-2")}>
        pick
      </button>
    </div>
  );
}

describe("CameraPreferencesProvider", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("enumerates videoinput devices and syncs mirror + device selection", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      mediaDevices: {
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: "audioinput", deviceId: "mic-1", label: "Mic" },
          { kind: "videoinput", deviceId: "cam-1", label: "Front Cam" },
          { kind: "videoinput", deviceId: "cam-2", label: "" },
        ]),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      },
    });

    render(
      <CameraPreferencesProvider>
        <Harness />
      </CameraPreferencesProvider>,
    );

    await waitFor(() =>
      expect(screen.getByTestId("device-count")).toHaveTextContent("2"),
    );
    expect(screen.getByTestId("mirrored")).toHaveTextContent("true");

    fireEvent.click(screen.getByText("toggle"));
    expect(screen.getByTestId("mirrored")).toHaveTextContent("false");
    expect(window.localStorage.getItem("signify:camera-mirrored")).toBe("false");

    fireEvent.click(screen.getByText("pick"));
    expect(screen.getByTestId("selected-device")).toHaveTextContent("cam-2");
    expect(window.localStorage.getItem("signify:camera-device-id")).toBe("cam-2");
  });
});
