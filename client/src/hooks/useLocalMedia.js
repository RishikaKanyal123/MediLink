import { useEffect, useState } from "react";

function describeError(err) {
  switch (err?.name) {
    case "NotAllowedError":
      return "Camera/microphone permission was denied. Allow access in the browser address bar and reload.";
    case "NotFoundError":
      return "No camera or microphone was found on this device.";
    case "NotReadableError":
      return "The camera is being used by another app or tab.";
    default:
      return err?.message || "Could not access the camera.";
  }
}

// facing: "user" (front / selfie camera) or "environment" (rear camera).
// It is only a preference: a laptop with one camera still works either way.
export default function useLocalMedia(facing = "user") {
  const [stream, setStream] = useState(null);
  const [error, setError] = useState("");
  const [canSwitch, setCanSwitch] = useState(false); // does this device have more than one camera?

  useEffect(() => {
    let active = true;
    let current = null;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser does not support camera access.");
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          },
          audio: true,
        });
        if (!active) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        current = s;
        setStream(s);
        setError("");

        const devices = await navigator.mediaDevices.enumerateDevices();
        if (active) setCanSwitch(devices.filter((d) => d.kind === "videoinput").length > 1);
      } catch (err) {
        if (active) setError(describeError(err));
      }
    }

    start();

    // Stopping the old camera first matters: many phones cannot open two cameras at once
    return () => {
      active = false;
      current?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  return { stream, error, canSwitch };
}