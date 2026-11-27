import { useEffect, useRef } from "react";
import RegionTracker from "../lib/regionTracker";

const WORK_WIDTH = 160; // tracking runs on a small copy of the picture
const TICK_MS = 80; // about 12 updates per second
const MIN_MOVE = 0.003; // ignore changes smaller than 0.3% of the picture

const round = (v) => Math.round(v * 10000) / 10000;

// Follows the region the other side marked on MY camera.
// anchor: the marked box (changes every time the other side marks a new one)
// onUpdate({ roi, status }): called when the box moves or the status changes
export default function useRegionTracker({ videoRef, anchor, onUpdate }) {
  const onUpdateRef = useRef(onUpdate);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    if (!anchor) return undefined;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const tracker = new RegionTracker();
    let started = false;
    let last = null;

    function grabFrame() {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth) return null;

      const w = WORK_WIDTH;
      const h = Math.max(1, Math.round((w * video.videoHeight) / video.videoWidth));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(video, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);

      const gray = new Uint8Array(w * h);
      for (let i = 0, j = 0; i < gray.length; i += 1, j += 4) {
        gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
      }
      return { gray, w, h };
    }

    function tick() {
      const frame = grabFrame();
      if (!frame) return;

      let result;
      if (!started) {
        tracker.init(frame.gray, frame.w, frame.h, anchor);
        started = true;
        result = tracker.result();
      } else {
        result = tracker.update(frame.gray);
      }

      const box = {
        x: round(result.box.x),
        y: round(result.box.y),
        w: round(result.box.w),
        h: round(result.box.h),
      };
      const changed =
        !last ||
        last.status !== result.status ||
        Math.abs(box.x - last.box.x) > MIN_MOVE ||
        Math.abs(box.y - last.box.y) > MIN_MOVE;

      if (changed) {
        last = { box, status: result.status };
        onUpdateRef.current?.({ roi: box, status: result.status });
      }
    }

    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [anchor, videoRef]);
}