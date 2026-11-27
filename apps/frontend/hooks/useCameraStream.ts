"use client";

import { useCallback, useRef, useState } from "react";
import { useCameraPreferences } from "@/components/providers/CameraPreferencesProvider";

export type CameraFacing = "user" | "environment";

export interface OpenCameraOptions {
  facingMode?: CameraFacing;
  deviceId?: string;
  idealWidth?: number;
  idealHeight?: number;
}

export function classifyCameraError(
  error: unknown,
): "error-permission" | "error-device" {
  const name = (error as { name?: string } | null)?.name;
  return name === "NotAllowedError" || name === "PermissionDeniedError"
    ? "error-permission"
    : "error-device";
}

export function useCameraStream() {
  const {
    devices,
    selectedDeviceId,
    setSelectedDeviceId,
    isMirrored,
    setIsMirrored,
    toggleMirrored,
    refreshDevices,
  } = useCameraPreferences();
  const [facingMode, setFacingMode] = useState<CameraFacing>("user");
  const streamRef = useRef<MediaStream | null>(null);

  const stopStream = useCallback((video?: HTMLVideoElement | null) => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (video) {
      video.srcObject = null;
    }
  }, []);

  const openStream = useCallback(
    async (options: OpenCameraOptions = {}): Promise<MediaStream> => {
      const idealWidth = options.idealWidth ?? 640;
      const idealHeight = options.idealHeight ?? 480;
      const targetFacing = options.facingMode ?? facingMode;
      const preferredDeviceId =
        options.deviceId !== undefined ? options.deviceId : selectedDeviceId;

      let stream: MediaStream;
      if (preferredDeviceId) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: { exact: preferredDeviceId },
              width: { ideal: idealWidth },
              height: { ideal: idealHeight },
            },
            audio: false,
          });
        } catch (error) {
          const name = (error as { name?: string } | null)?.name;
          if (name === "OverconstrainedError" || name === "NotFoundError") {
            stream = await navigator.mediaDevices.getUserMedia({
              video: {
                facingMode: targetFacing,
                width: { ideal: idealWidth },
                height: { ideal: idealHeight },
              },
              audio: false,
            });
          } else {
            throw error;
          }
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: targetFacing,
            width: { ideal: idealWidth },
            height: { ideal: idealHeight },
          },
          audio: false,
        });
      }

      streamRef.current = stream;
      // Re-enumerate after permission grant so camera labels populate in SettingsDrawer.
      void refreshDevices();
      return stream;
    },
    [facingMode, refreshDevices, selectedDeviceId],
  );

  const nextFacingMode = useCallback((): CameraFacing => {
    const next: CameraFacing = facingMode === "user" ? "environment" : "user";
    setFacingMode(next);
    setSelectedDeviceId("");
    setIsMirrored(next === "user");
    return next;
  }, [facingMode, setIsMirrored, setSelectedDeviceId]);

  return {
    streamRef,
    devices,
    selectedDeviceId,
    hasMultipleCameras: devices.length > 1,
    facingMode,
    isMirrored,
    setIsMirrored,
    toggleMirrored,
    openStream,
    stopStream,
    nextFacingMode,
  };
}
