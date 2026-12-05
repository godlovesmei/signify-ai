"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { MediaDeviceOption } from "@/components/layout/SettingsDrawer";

const MIRROR_STORAGE_KEY = "signify:camera-mirrored";
const DEVICE_STORAGE_KEY = "signify:camera-device-id";

export interface CameraPreferencesContextValue {
  devices: MediaDeviceOption[];
  selectedDeviceId: string;
  isMirrored: boolean;
  setSelectedDeviceId: (deviceId: string) => void;
  setIsMirrored: (mirrored: boolean | ((prev: boolean) => boolean)) => void;
  toggleMirrored: () => void;
  refreshDevices: () => Promise<MediaDeviceOption[]>;
}

const CameraPreferencesContext =
  createContext<CameraPreferencesContextValue | null>(null);

function readStoredMirrored(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(MIRROR_STORAGE_KEY);
    if (raw === "false") return false;
    if (raw === "true") return true;
  } catch {
    return true;
  }
  return true;
}

function readStoredDeviceId(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(DEVICE_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

async function enumerateVideoDevices(): Promise<MediaDeviceOption[]> {
  if (
    typeof navigator === "undefined" ||
    !navigator.mediaDevices?.enumerateDevices
  ) {
    return [];
  }
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    return list
      .filter((device) => device.kind === "videoinput" && device.deviceId)
      .map((device, index) => ({
        deviceId: device.deviceId,
        label: device.label || `Camera ${index + 1}`,
      }));
  } catch {
    return [];
  }
}

export function CameraPreferencesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [devices, setDevices] = useState<MediaDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceIdState] =
    useState<string>(readStoredDeviceId);
  const [isMirrored, setIsMirroredState] = useState<boolean>(readStoredMirrored);

  const refreshDevices = useCallback(async () => {
    const next = await enumerateVideoDevices();
    setDevices(next);
    setSelectedDeviceIdState((current) => {
      if (current && next.length > 0 && !next.some((d) => d.deviceId === current)) {
        return next[0].deviceId;
      }
      return current;
    });
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    const syncDevices = () => {
      void enumerateVideoDevices().then((next) => {
        if (!active) return;
        setDevices(next);
        setSelectedDeviceIdState((current) => {
          if (current && next.length > 0 && !next.some((d) => d.deviceId === current)) {
            return next[0].deviceId;
          }
          return current;
        });
      });
    };

    syncDevices();
    const mediaDevices =
      typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!mediaDevices?.addEventListener) {
      return () => {
        active = false;
      };
    }
    mediaDevices.addEventListener("devicechange", syncDevices);
    return () => {
      active = false;
      mediaDevices.removeEventListener("devicechange", syncDevices);
    };
  }, []);

  const setSelectedDeviceId = useCallback((deviceId: string) => {
    setSelectedDeviceIdState(deviceId);
    try {
      if (deviceId) {
        window.localStorage.setItem(DEVICE_STORAGE_KEY, deviceId);
      } else {
        window.localStorage.removeItem(DEVICE_STORAGE_KEY);
      }
    } catch {
      // Preference still applies in memory.
    }
  }, []);

  const setIsMirrored = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setIsMirroredState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        try {
          window.localStorage.setItem(MIRROR_STORAGE_KEY, String(resolved));
        } catch {
          // Preference still applies in memory.
        }
        return resolved;
      });
    },
    [],
  );

  const toggleMirrored = useCallback(() => {
    setIsMirrored((prev) => !prev);
  }, [setIsMirrored]);

  const value = useMemo<CameraPreferencesContextValue>(
    () => ({
      devices,
      selectedDeviceId,
      isMirrored,
      setSelectedDeviceId,
      setIsMirrored,
      toggleMirrored,
      refreshDevices,
    }),
    [
      devices,
      isMirrored,
      refreshDevices,
      selectedDeviceId,
      setIsMirrored,
      setSelectedDeviceId,
      toggleMirrored,
    ],
  );

  return (
    <CameraPreferencesContext.Provider value={value}>
      {children}
    </CameraPreferencesContext.Provider>
  );
}

/**
 * Safe hook that falls back to local component state when rendered outside
 * WorkspaceShell (e.g. isolated unit or integration tests).
 */
export function useCameraPreferences(): CameraPreferencesContextValue {
  const ctx = useContext(CameraPreferencesContext);
  const [fallbackDevices, setFallbackDevices] = useState<MediaDeviceOption[]>([]);
  const [fallbackDeviceId, setFallbackDeviceId] = useState("");
  const [fallbackMirrored, setFallbackMirrored] = useState(true);

  const fallbackRefresh = useCallback(async () => {
    const next = await enumerateVideoDevices();
    setFallbackDevices(next);
    return next;
  }, []);

  const fallbackToggle = useCallback(() => {
    setFallbackMirrored((prev) => !prev);
  }, []);

  const fallbackValue = useMemo<CameraPreferencesContextValue>(
    () => ({
      devices: fallbackDevices,
      selectedDeviceId: fallbackDeviceId,
      isMirrored: fallbackMirrored,
      setSelectedDeviceId: setFallbackDeviceId,
      setIsMirrored: setFallbackMirrored,
      toggleMirrored: fallbackToggle,
      refreshDevices: fallbackRefresh,
    }),
    [
      fallbackDeviceId,
      fallbackDevices,
      fallbackMirrored,
      fallbackRefresh,
      fallbackToggle,
    ],
  );

  return ctx ?? fallbackValue;
}
