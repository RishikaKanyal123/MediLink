import { useEffect, useRef, useState } from "react";
import {
  clamp,
  contentRect,
  dragRect,
  finishDrag,
  hitTestAll,
  round4,
  startDrag,
} from "../lib/roiGeometry";
import { MAX_REGIONS } from "../lib/mosaic";

const CURSOR = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  move: "move",
};

function labelFor(roi, index, total) {
  const base = total > 1 ? `Priority ${index + 1}` : "Priority";
  if (roi.status === "lost") return `${base}: searching...`;
  if (roi.status === "fixed") return `${base} (fixed)`;
  return base;
}

// rois: [{ id, x, y, w, h, status? }]  (fractions of the picture)
// onAdd(box) / onUpdate(id, box): make the overlay interactive; leave both out for a display-only overlay
// onLimit(): called when the person tries to add a region but the maximum is already marked
// source: optional { w, h } size of the picture being shown (used when it is drawn on a canvas)
export default function RoiOverlay({
  videoRef,
  source,
  rois = [],
  onAdd,
  onUpdate,
  onLimit,
  showLabels = false,
  mirrored = false,
  max = MAX_REGIONS,
}) {
  const layerRef = useRef(null);
  const dragRef = useRef(null);
  const sourceRef = useRef(source);
  const [draft, setDraft] = useState(null); // { id: string | null, rect }
  const [cursor, setCursor] = useState("crosshair");
  const [layout, setLayout] = useState({ bw: 0, bh: 0, vw: 0, vh: 0 });

  const interactive = typeof onAdd === "function" && typeof onUpdate === "function";
  const full = rois.length >= max;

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
    const { p, c } = pointFromEvent(e);

    const hit = hitTestAll(rois, p, c);
    let drag;
    if (hit) {
      // grab an existing box: move it, or resize it from a corner
      drag = startDrag(
        rois.find((r) => r.id === hit.id),
        p,
        c
      );
      drag.id = hit.id;
    } else {
      if (full) {
        onLimit?.();
        return;
      }
      // empty space: start a new box
      drag = startDrag(null, p, c);
      drag.id = null;
    }

    layerRef.current.setPointerCapture(e.pointerId);
    drag.startX = e.clientX;
    drag.startY = e.clientY;
    dragRef.current = drag;
    setDraft({ id: drag.id, rect: dragRect(drag, p) });
  }

  function onPointerMove(e) {
    if (!interactive) return;
    const { p, c } = pointFromEvent(e);
    const drag = dragRef.current;

    if (!drag) {
      // Just hovering: show what a click would do
      const hit = hitTestAll(rois, p, c);
      if (hit) setCursor(CURSOR[hit.part]);
      else setCursor(full ? "not-allowed" : "crosshair");
      return;
    }

    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 8) {
      drag.moved = true;
    }
    setDraft({ id: drag.id, rect: dragRect(drag, p) });
  }

  function onPointerUp(e) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraft(null);
    if (!drag) return;

    const { p, c } = pointFromEvent(e);
    const box = finishDrag(drag, p, c);
    if (!box) return;

    const rounded = {
      x: round4(box.x),
      y: round4(box.y),
      w: round4(box.w),
      h: round4(box.h),
    };
    if (drag.id) onUpdate(drag.id, rounded);
    else onAdd(rounded);
  }

  function onPointerCancel() {
    dragRef.current = null;
    setDraft(null);
  }

  // Boxes to draw: the saved ones (the one being dragged follows the pointer),
  // plus a new box while one is being drawn
  const shown = rois.map((r) => (draft && draft.id === r.id ? { ...r, ...draft.rect } : r));
  if (draft && draft.id === null) shown.push({ id: "__new", ...draft.rect });

  const vw = source?.w || layout.vw;
  const vh = source?.h || layout.vh;
  const c = contentRect(vw, vh, layout.bw, layout.bh);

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
      {shown.map((r, i) => {
        const x = mirrored ? 1 - (r.x + r.w) : r.x;
        const beingDragged = draft && draft.id === r.id;
        const drawing = r.id === "__new";
        return (
          <div
            key={r.id}
            className={`roi-box${beingDragged || drawing ? " drawing" : ""}${
              r.status ? ` ${r.status}` : ""
            }`}
            style={{
              left: c.x + x * c.w,
              top: c.y + r.y * c.h,
              width: r.w * c.w,
              height: r.h * c.h,
            }}
          >
            {showLabels && !beingDragged && !drawing && (
              <span className="roi-tag">{labelFor(r, i, rois.length)}</span>
            )}
            {interactive && (
              <>
                <span className="roi-handle nw" />
                <span className="roi-handle ne" />
                <span className="roi-handle sw" />
                <span className="roi-handle se" />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}