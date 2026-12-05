import { useEffect, useRef } from "react";
import RegionTracker from "../lib/regionTracker";

const WORK_WIDTH = 160; // tracking runs on a small copy of the picture
const TICK_MS = 80; // about 12 updates per second
const MIN_MOVE = 0.003; // ignore changes smaller than 0.3% of the picture

const round = (v) => Math.round(v * 10000) / 10000;
const keyOf = (a) => `${a.x},${a.y},${a.w},${a.h}`;

// Has anything worth reporting changed since the last report?
function differs(last, next) {
  if (!last) return true;
  const ids = Object.keys(next);
  if (ids.length !== Object.keys(last).length) return true;
  return ids.some((id) => {
    const a = last[id];
    const b = next[id];
    return (
      !a ||
      a.status !== b.status ||
      Math.abs(a.roi.x - b.roi.x) > MIN_MOVE ||
      Math.abs(a.roi.y - b.roi.y) > MIN_MOVE
    );
  });
}

// Follows every region the other side marked on MY camera, one tracker per region.
// anchors: [{ id, x, y, w, h }]. A region's tracker restarts only when that region is
// marked or moved again by the other side, so the other regions keep following undisturbed.
// onUpdate({ [id]: { roi, status } }): called when a box moves or a status changes
export default function useRegionTracker({ videoRef, anchors, onUpdate }) {
  const onUpdateRef = useRef(onUpdate);
  const anchorsRef = useRef(anchors);

  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    anchorsRef.current = anchors;
  }, [anchors]);

  const hasAnchors = anchors.length > 0;

  useEffect(() => {
    if (!hasAnchors) return undefined;

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const trackers = new Map(); // id -> { tracker, key }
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

      const list = anchorsRef.current;
      const ids = new Set(list.map((a) => a.id));
      for (const id of trackers.keys()) {
        if (!ids.has(id)) trackers.delete(id);
      }

      const out = {};
      for (const a of list) {
        const key = keyOf(a);
        let entry = trackers.get(a.id);
        let result;

        if (!entry || entry.key !== key) {
          const tracker = new RegionTracker();
          tracker.init(frame.gray, frame.w, frame.h, a);
          entry = { tracker, key };
          trackers.set(a.id, entry);
          result = tracker.result();
        } else {
          result = entry.tracker.update(frame.gray);
        }

        out[a.id] = {
          roi: {
            x: round(result.box.x),
            y: round(result.box.y),
            w: round(result.box.w),
            h: round(result.box.h),
          },
          status: result.status,
        };
      }

      if (differs(last, out)) {
        last = out;
        onUpdateRef.current?.(out);
      }
    }

    tick();
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, [hasAnchors, videoRef]);
}