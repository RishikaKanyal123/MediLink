// Translation-only region tracker for the priority region.
//
// How it works (no training, no libraries):
//  * The marked box plus a little surrounding context is saved as a template.
//  * Every new frame, the template is compared with nearby positions using
//    zero-mean normalised cross-correlation (ZNCC), which ignores brightness changes.
//  * The best match moves the box. If matches stay poor the status becomes "lost"
//    and the search widens until the region is found again.
//  * A patch with almost no texture (flat skin, blank wall) cannot be tracked
//    reliably, so the status becomes "fixed" and the box stays where it was marked.
//
// Limits: it follows movement (left/right/up/down). It does not follow zoom or rotation.

const CONTEXT = 0.25; // template includes 25% extra around the box on every side
const MIN_STD = 6; // below this grey-level spread a patch is too flat to track
const RADIUS = 10; // search radius (work pixels) while tracking
const RADIUS_LOST = 30; // wider search while lost
const ACCEPT = 0.55; // minimum score to accept a match
const REACQUIRE = 0.7; // minimum score to recover from "lost"
const UPDATE_SCORE = 0.85; // refresh the template only after a very good match
const UPDATE_RATE = 0.1; // how fast the template adapts
const LOST_AFTER = 6; // poor matches in a row before declaring "lost"
const SMOOTH = 0.6; // 1 = jump straight to the match, lower = smoother
const MAX_SAMPLES = 1500; // keeps the cost per frame low on weak phones

export default class RegionTracker {
  constructor() {
    this.tpl = null;
    this.status = "fixed";
  }

  init(gray, w, h, box) {
    this.w = w;
    this.h = h;
    this.status = "fixed";
    this.poor = 0;
    this.score = 0;

    const bw = Math.min(w, Math.max(8, box.w * w));
    const bh = Math.min(h, Math.max(8, box.h * h));
    const bx = Math.min(w - bw, Math.max(0, box.x * w));
    const by = Math.min(h - bh, Math.max(0, box.y * h));
    this.bw = bw;
    this.bh = bh;

    const x0 = Math.max(0, Math.floor(bx - bw * CONTEXT));
    const y0 = Math.max(0, Math.floor(by - bh * CONTEXT));
    const x1 = Math.min(w, Math.ceil(bx + bw + bw * CONTEXT));
    const y1 = Math.min(h, Math.ceil(by + bh + bh * CONTEXT));
    this.tw = x1 - x0;
    this.th = y1 - y0;
    this.px = x0;
    this.py = y0;
    this.ox = bx - x0; // box position inside the template
    this.oy = by - y0;

    const stride = Math.max(1, Math.ceil(Math.sqrt((this.tw * this.th) / MAX_SAMPLES)));
    const offs = [];
    for (let ry = 0; ry < this.th; ry += stride) {
      for (let rx = 0; rx < this.tw; rx += stride) {
        offs.push(ry * w + rx);
      }
    }
    this.offs = Int32Array.from(offs);
    this.tplRaw = new Float32Array(this.offs.length);
    const base = y0 * w + x0;
    for (let k = 0; k < this.offs.length; k++) {
      this.tplRaw[k] = gray[base + this.offs[k]];
    }
    this.prepareTemplate();
    this.tpl = true;

    this.status = this.std < MIN_STD ? "fixed" : "tracking";
  }

  // Zero-mean copy of the template plus its norm
  prepareTemplate() {
    const n = this.tplRaw.length;
    let sum = 0;
    for (let k = 0; k < n; k++) sum += this.tplRaw[k];
    const mean = sum / n;
    this.tplS = new Float32Array(n);
    let sq = 0;
    for (let k = 0; k < n; k++) {
      const d = this.tplRaw[k] - mean;
      this.tplS[k] = d;
      sq += d * d;
    }
    this.tplNorm = Math.sqrt(sq);
    this.std = Math.sqrt(sq / n);
  }

  search(gray, cx, cy, radius) {
    const { w, h, tw, th, offs, tplS, tplNorm } = this;
    const n = offs.length;
    const maxX = w - tw;
    const maxY = h - th;
    const xc = Math.min(maxX, Math.max(0, cx));
    const yc = Math.min(maxY, Math.max(0, cy));
    const xMin = Math.max(0, xc - radius);
    const xMax = Math.min(maxX, xc + radius);
    const yMin = Math.max(0, yc - radius);
    const yMax = Math.min(maxY, yc + radius);

    let bestScore = -1;
    let bestX = xc;
    let bestY = yc;

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const base = y * w + x;
        let sI = 0;
        let sII = 0;
        let sTI = 0;
        for (let k = 0; k < n; k++) {
          const v = gray[base + offs[k]];
          sI += v;
          sII += v * v;
          sTI += tplS[k] * v;
        }
        const varI = sII - (sI * sI) / n;
        if (varI < 1e-6) continue;
        const score = sTI / (tplNorm * Math.sqrt(varI));
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }
    return { score: bestScore, x: bestX, y: bestY };
  }

  refreshTemplate(gray, x, y) {
    const base = y * this.w + x;
    for (let k = 0; k < this.offs.length; k++) {
      const v = gray[base + this.offs[k]];
      this.tplRaw[k] += UPDATE_RATE * (v - this.tplRaw[k]);
    }
    this.prepareTemplate();
  }

  update(gray) {
    if (!this.tpl || this.status === "fixed") return this.result();

    const lost = this.status === "lost";
    const best = this.search(
      gray,
      Math.round(this.px),
      Math.round(this.py),
      lost ? RADIUS_LOST : RADIUS
    );
    this.score = best.score;

    if (best.score >= (lost ? REACQUIRE : ACCEPT)) {
      if (lost) {
        this.px = best.x;
        this.py = best.y;
        this.status = "tracking";
      } else {
        this.px += SMOOTH * (best.x - this.px);
        this.py += SMOOTH * (best.y - this.py);
      }
      this.poor = 0;
      if (best.score >= UPDATE_SCORE) this.refreshTemplate(gray, best.x, best.y);
    } else if (!lost) {
      this.poor += 1;
      if (this.poor >= LOST_AFTER) this.status = "lost";
    }
    return this.result();
  }

  result() {
    return {
      box: {
        x: (this.px + this.ox) / this.w,
        y: (this.py + this.oy) / this.h,
        w: this.bw / this.w,
        h: this.bh / this.h,
      },
      status: this.status,
      score: this.score,
    };
  }
}