// Pure geometry for the priority-region overlay (no React, so it can be tested on its own).
// All rectangles are fractions of the camera picture: { x, y, w, h } with values 0..1.

export const MIN_SIZE = 0.03; // smallest box a drag may create (3% of the picture)
export const HANDLE_PX = 16; // how close (in screen pixels) a click must be to a corner

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const round4 = (v) => Math.round(v * 10000) / 10000;

// Where the picture actually sits inside its box (the video uses object-fit: contain)
export function contentRect(vw, vh, bw, bh) {
  if (!vw || !vh || !bw || !bh) {
    return { x: 0, y: 0, w: bw || 1, h: bh || 1 };
  }
  const scale = Math.min(bw / vw, bh / vh);
  const w = vw * scale;
  const h = vh * scale;
  return { x: (bw - w) / 2, y: (bh - h) / 2, w, h };
}

export function rectFromPoints(ax, ay, bx, by) {
  return {
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    w: Math.abs(bx - ax),
    h: Math.abs(by - ay),
  };
}

// What is under the pointer? "nw" | "ne" | "sw" | "se" (corners), "move" (inside), or null.
// p is the pointer position as fractions of the picture, c is the picture size in pixels.
export function hitTest(r, p, c) {
  const corners = [
    { name: "nw", x: r.x, y: r.y },
    { name: "ne", x: r.x + r.w, y: r.y },
    { name: "sw", x: r.x, y: r.y + r.h },
    { name: "se", x: r.x + r.w, y: r.y + r.h },
  ];
  for (const k of corners) {
    if (Math.hypot((p.x - k.x) * c.w, (p.y - k.y) * c.h) <= HANDLE_PX) return k.name;
  }
  if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return "move";
  return null;
}

// Like hitTest, but for several boxes ({ id, x, y, w, h }). Corners win over insides, and a box
// drawn later (on top) wins over an earlier one. Returns { id, part } or null.
export function hitTestAll(rois, p, c) {
  for (let i = rois.length - 1; i >= 0; i--) {
    const hit = hitTest(rois[i], p, c);
    if (hit && hit !== "move") return { id: rois[i].id, part: hit };
  }
  for (let i = rois.length - 1; i >= 0; i--) {
    if (hitTest(rois[i], p, c) === "move") return { id: rois[i].id, part: "move" };
  }
  return null;
}

// A simple click: a square box (30% of the shorter side) centred on the click
export function clickBox(p, c) {
  const side = 0.3 * Math.min(c.w, c.h);
  const w = side / c.w;
  const h = side / c.h;
  return {
    x: clamp(p.x - w / 2, 0, 1 - w),
    y: clamp(p.y - h / 2, 0, 1 - h),
    w,
    h,
  };
}

// Start of a drag: draw a new box, move the existing one, or resize it from a corner
export function startDrag(roi, p, c) {
  const hit = roi ? hitTest(roi, p, c) : null;
  const drag = {
    mode: "draw",
    x0: p.x,
    y0: p.y,
    anchorX: p.x,
    anchorY: p.y,
    base: null,
    moved: false,
  };
  if (hit === "move") {
    drag.mode = "move";
    drag.base = { ...roi };
  } else if (hit) {
    drag.mode = "resize";
    drag.base = { ...roi };
    // the corner opposite to the one grabbed stays where it is
    drag.anchorX = hit.includes("w") ? roi.x + roi.w : roi.x;
    drag.anchorY = hit.includes("n") ? roi.y + roi.h : roi.y;
  }
  return drag;
}

// The box to show while the pointer is at p
export function dragRect(drag, p) {
  if (drag.mode === "move") {
    const b = drag.base;
    return {
      x: clamp(b.x + (p.x - drag.x0), 0, 1 - b.w),
      y: clamp(b.y + (p.y - drag.y0), 0, 1 - b.h),
      w: b.w,
      h: b.h,
    };
  }
  if (drag.mode === "resize") {
    return rectFromPoints(drag.anchorX, drag.anchorY, p.x, p.y);
  }
  return rectFromPoints(drag.x0, drag.y0, p.x, p.y);
}

// The box to save when the pointer is released, or null if nothing should change
export function finishDrag(drag, p, c) {
  const rect = dragRect(drag, p);
  const big = rect.w > MIN_SIZE && rect.h > MIN_SIZE;
  if (drag.mode === "move") return drag.moved ? rect : null;
  if (drag.mode === "resize") return big ? rect : null;
  if (drag.moved && big) return rect;
  return clickBox(p, c);
}