import { useEffect, useRef, useState } from "react";
import {
  clamp,
  contentRect,
  dragRect,
  finishDrag,
  hitTest,
  round4,
  startDrag,
} from "../lib/roiGeometry";

const CURSOR = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  move: "move",
};

// source: optional { w, h } size of the picture being shown (used when it is drawn on a canvas)
export default function RoiOverlay({
  videoRef,
  source,
  roi,
  onChange,
  label,
  status,
  mirrored = false,
}) {
  const layerRef = useRef(null);
  const dragRef = useRef(null);
  const sourceRef = useRef(source);
  const [draft, setDraft] = useState(null);
  const [cursor, setCursor] = useState("crosshair");
  const [layout, setLayout] = useState({ bw: 0, bh: 0, vw: 0, vh: 0 });

  const interactive = typeof onChange === "function";

  useEffect(() => {
    sourceRef.current = source;
  }, [source]);

  // Re-measure when the layout or the video size changes
  useEffect(() => {
    const layer = layerRef.current;
    const video = videoRef.current;
    if (!layer) return undefined;

    const measure = () =>
      setLayout({
        bw: layer.clientWidth,
        bh: layer.clientHeight,
        vw: video?.videoWidth || 0,
        vh: video?.videoHeight || 0,
      });

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(layer);
    video?.addEventListener("loadedmetadata", measure);
    video?.addEventListener("resize", measure);

    return () => {
      observer.disconnect();
      video?.removeEventListener("loadedmetadata", measure);
      video?.removeEventListener("resize", measure);
    };
  }, [videoRef]);

  function pictureSize() {
    const s = sourceRef.current;
    if (s?.w && s?.h) return { w: s.w, h: s.h };
    const v = videoRef.current;
    return { w: v?.videoWidth || 0, h: v?.videoHeight || 0 };
  }

  // Pointer position as fractions of the picture, plus the picture size in pixels
  function pointFromEvent(e) {
    const rect = layerRef.current.getBoundingClientRect();
    const size = pictureSize();
    const c = contentRect(size.w, size.h, rect.width, rect.height);
    return {
      p: {
        x: clamp((e.clientX - rect.left - c.x) / c.w, 0, 1),
        y: clamp((e.clientY - rect.top - c.y) / c.h, 0, 1),
      },
      c,
    };
  }

  function onPointerDown(e) {
    if (!interactive) return;
    e.preventDefault();
    layerRef.current.setPointerCapture(e.pointerId);
    const { p, c } = pointFromEvent(e);
    const drag = startDrag(roi, p, c);
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    dragRef.current = drag;
    setDraft(dragRect(drag, p));
  }

  function onPointerMove(e) {
    if (!interactive) return;
    const { p, c } = pointFromEvent(e);
    const drag = dragRef.current;

    if (!drag) {
      // Just hovering: show what a click would do
      const hit = roi ? hitTest(roi, p, c) : null;
      setCursor(hit ? CURSOR[hit] : "crosshair");
      return;
    }

    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 8) {
      drag.moved = true;
    }
    setDraft(dragRect(drag, p));
  }

  function onPointerUp(e) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraft(null);
    if (!drag) return;

    const { p, c } = pointFromEvent(e);
    const box = finishDrag(drag, p, c);
    if (!box) return;

    onChange({
      x: round4(box.x),
      y: round4(box.y),
      w: round4(box.w),
      h: round4(box.h),
    });
  }

  function onPointerCancel() {
    dragRef.current = null;
    setDraft(null);
  }

  // Box to draw: the one being dragged, otherwise the saved region
  const shown = draft ?? roi;

  let boxStyle = null;
  if (shown) {
    const vw = source?.w || layout.vw;
    const vh = source?.h || layout.vh;
    const c = contentRect(vw, vh, layout.bw, layout.bh);
    const x = mirrored ? 1 - (shown.x + shown.w) : shown.x;
    boxStyle = {
      left: c.x + x * c.w,
      top: c.y + shown.y * c.h,
      width: shown.w * c.w,
      height: shown.h * c.h,
    };
  }

  return (
    <div
      ref={layerRef}
      className={`roi-layer${interactive ? " interactive" : ""}`}
      style={interactive ? { cursor } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {boxStyle && (
        <div
          className={`roi-box${draft ? " drawing" : ""}${status ? ` ${status}` : ""}`}
          style={boxStyle}
        >
          {label && !draft && <span className="roi-tag">{label}</span>}
          {interactive && (
            <>
              <span className="roi-handle nw" />
              <span className="roi-handle ne" />
              <span className="roi-handle sw" />
              <span className="roi-handle se" />
            </>
          )}
        </div>
      )}
    </div>
  );
}