import { useEffect, useRef } from "react";
import { MOSAIC_H, MOSAIC_W, drawMosaic } from "../lib/mosaic";

// While `enabled`, the camera track is swapped for a small "region mosaic" canvas track.
// When it stops, the camera track is put back. No renegotiation is needed.
export default function useRoiSender({ videoRef, localStream, getPc, enabled, regions, fps }) {
const regionsRef = useRef(regions);
  const fpsRef = useRef(fps);

  useEffect(() => {
   regionsRef.current = regions;
  }, [regions]);

  useEffect(() => {
    fpsRef.current = fps;
  }, [fps]);

  useEffect(() => {
    if (!enabled) return undefined;

    const pc = getPc();
    const cameraTrack = localStream?.getVideoTracks()[0];
    if (!pc || !cameraTrack) return undefined;

    const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
    if (!sender) return undefined;

    const canvas = document.createElement("canvas");
    canvas.width = MOSAIC_W;
    canvas.height = MOSAIC_H;
    const ctx = canvas.getContext("2d");

    let stopped = false;
    let timer = null;

    function draw() {
      const video = videoRef.current;
      const boxes = regionsRef.current;
      if (!video || !boxes || boxes.length === 0 || video.readyState < 2 || !video.videoWidth) return;
      drawMosaic(ctx, video, video.videoWidth, video.videoHeight, boxes);
    }

    function loop() {
      if (stopped) return;
      draw();
      timer = setTimeout(loop, 1000 / Math.max(1, fpsRef.current));
    }

    draw(); // so the first captured frame is not empty
    const canvasTrack = canvas.captureStream().getVideoTracks()[0];
    sender
      .replaceTrack(canvasTrack)
      .catch((err) => console.error("could not start the region mosaic:", err));
    loop();

    return () => {
      stopped = true;
      clearTimeout(timer);
      sender.replaceTrack(cameraTrack).catch(() => {});
      canvasTrack.stop();
    };
  }, [enabled, getPc, localStream, videoRef]);
}