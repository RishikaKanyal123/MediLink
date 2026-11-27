import { useEffect, useRef } from "react";
import {
  HEADER_H,
  HEADER_W,
  composeFrame,
  isMosaicShape,
  readHeader,
} from "../lib/mosaic";

const OUT_WIDTH = 960; // width of the rebuilt picture
const LEAVE_AFTER = 20; // unreadable headers in a row before giving up on the mosaic view

// Draws the incoming video onto a canvas. When a frame is a region mosaic, the full picture
// is rebuilt first. Otherwise the frame is copied as it is.
// onInfo({ w, h, mosaic }) is called whenever the picture size or mode changes.
export default function useRemoteRender({ videoRef, canvasRef, onInfo }) {
  const onInfoRef = useRef(onInfo);

  useEffect(() => {
    onInfoRef.current = onInfo;
  }, [onInfo]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return undefined;

    const ctx = canvas.getContext("2d");
    const scratchCanvas = document.createElement("canvas");
    scratchCanvas.width = HEADER_W;
    scratchCanvas.height = HEADER_H;
    const scratch = scratchCanvas.getContext("2d", { willReadFrequently: true });

    const useRvfc = typeof video.requestVideoFrameCallback === "function";
    let stopped = false;
    let handle = 0;
    let header = null;
    let misses = 0;
    let lastKey = "";

    function report(w, h, mosaic) {
      const key = `${w}x${h}:${mosaic}`;
      if (key === lastKey) return;
      lastKey = key;
      onInfoRef.current?.({ w, h, mosaic });
    }

    function render() {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || video.readyState < 2) return;

      let mosaic = false;
      if (isMosaicShape(vw, vh)) {
        const found = readHeader(scratch, video, vw, vh);
        if (found) {
          header = found;
          misses = 0;
        } else {
          misses += 1;
        }
        mosaic = header !== null && misses < LEAVE_AFTER;
      } else {
        header = null;
        misses = 0;
      }

      if (mosaic) {
        const outW = OUT_WIDTH;
        const outH = Math.round(outW / (header.aspectCode / 64));
        if (canvas.width !== outW || canvas.height !== outH) {
          canvas.width = outW;
          canvas.height = outH;
        }
        composeFrame(ctx, video, vw, header, outW, outH);
        report(outW, outH, true);
      } else {
        if (canvas.width !== vw || canvas.height !== vh) {
          canvas.width = vw;
          canvas.height = vh;
        }
        ctx.drawImage(video, 0, 0, vw, vh);
        report(vw, vh, false);
      }
    }

    function schedule() {
      if (stopped) return;
      handle = useRvfc
        ? video.requestVideoFrameCallback(tick)
        : requestAnimationFrame(tick);
    }

    function tick() {
      try {
        render();
      } catch (err) {
        console.error("remote render error:", err);
      }
      schedule();
    }

    schedule();

    return () => {
      stopped = true;
      if (useRvfc) video.cancelVideoFrameCallback(handle);
      else cancelAnimationFrame(handle);
    };
  }, [videoRef, canvasRef]);
}