import { useEffect, useRef, useState } from "react";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v) => Math.round(v * 10000) / 10000;

// Where the picture actually sits inside its box (the video uses object-fit: contain)
function contentRect(vw, vh, bw, bh) {
  if (!vw || !vh || !bw || !bh) {
    return { x: 0, y: 0, w: bw || 1, h: bh || 1 };
  }
  const scale = Math.min(bw / vw, bh / vh);
  const w = vw * scale;
  const h = vh * scale;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

export default function RoiOverlay({ videoRef, roi, onChange, label, status, mirrored = false })  {
  const layerRef = useRef(null);
  const dragRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const [layout, setLayout] = useState({ bw: 0, bh: 0, vw: 0, vh: 0 });

  const interactive = typeof onChange === "function";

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

  function pointFromEvent(e) {
    const rect = layerRef.current.getBoundingClientRect();
    const video = videoRef.current;
    const c = contentRect(video?.videoWidth, video?.videoHeight, rect.width, rect.height);
    return {
      x: clamp((e.clientX - rect.left - c.x) / c.w, 0, 1),
      y: clamp((e.clientY - rect.top - c.y) / c.h, 0, 1),
      c,
    };
  }

  function onPointerDown(e) {
    if (!interactive) return;
    e.preventDefault();
    layerRef.current.setPointerCapture(e.pointerId);
    const p = pointFromEvent(e);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      x0: p.x,
      y0: p.y,
      moved: false,
    };
    setDraft({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  }

  function onPointerMove(e) {
    const drag = dragRef.current;
    if (!drag) return;
    const p = pointFromEvent(e);
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 8) {
      drag.moved = true;
    }
    setDraft({ x0: drag.x0, y0: drag.y0, x1: p.x, y1: p.y });
  }

  function onPointerUp(e) {
    const drag = dragRef.current;
    dragRef.current = null;
    setDraft(null);
    if (!drag) return;

    const p = pointFromEvent(e);
    const dw = Math.abs(p.x - drag.x0);
    const dh = Math.abs(p.y - drag.y0);
    let box;

    if (drag.moved && dw > 0.03 && dh > 0.03) {
      box = { x: Math.min(p.x, drag.x0), y: Math.min(p.y, drag.y0), w: dw, h: dh };
    } else {
      // A simple click: a square box (30% of the shorter side) centred on the click
      const side = 0.3 * Math.min(p.c.w, p.c.h);
      const bw = side / p.c.w;
      const bh = side / p.c.h;
      box = {
        x: clamp(drag.x0 - bw / 2, 0, 1 - bw),
        y: clamp(drag.y0 - bh / 2, 0, 1 - bh),
        w: bw,
        h: bh,
      };
    }

    onChange({
      x: round(box.x),
      y: round(box.y),
      w: round(box.w),
      h: round(box.h),
    });
  }

  function onPointerCancel() {
    dragRef.current = null;
    setDraft(null);
  }

  // Box to draw: the rectangle being dragged, otherwise the saved region
  let shown = roi;
  if (draft) {
    shown = {
      x: Math.min(draft.x0, draft.x1),
      y: Math.min(draft.y0, draft.y1),
      w: Math.abs(draft.x1 - draft.x0),
      h: Math.abs(draft.y1 - draft.y0),
    };
  }

  let boxStyle = null;
  if (shown) {
    const c = contentRect(layout.vw, layout.vh, layout.bw, layout.bh);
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
        </div>
      )}
    </div>
  );
}