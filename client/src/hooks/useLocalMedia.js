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

export default function useLocalMedia() {
  const [stream, setStream] = useState(null);
  const [error, setError] = useState("");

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
      } catch (err) {
        if (active) setError(describeError(err));
      }
    }

    start();

    return () => {
      active = false;
      current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return { stream, error };
}