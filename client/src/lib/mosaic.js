// "Region mosaic": one small video that carries
//   [ up to 4 region tiles at high detail | tiny background tile | header with the regions' positions ]
// The receiver rebuilds the full picture from it. Because everything travels in the same
// frame, the regions and the background always match, even when packets are delayed or lost.
//
// The region tiles always share the same square (TILE x TILE), so the bitrate does not grow
// when more regions are marked. Each region simply gets a smaller tile:
//   1 region : one big tile
//   2 regions: two tiles side by side
//   3 regions: the first (primary) region on top, the other two below it
//   4 regions: a 2 x 2 grid
//
// Layout (in pixels, before any encoder down-scaling):
//   0..383   x 0..383   region tiles (each region scaled to fit its tile, centred on grey)
//   384..543 x 0..89    background tile (the whole camera picture, shrunk)
//   400..527 x 112..207 header: 16 x 12 cells of 8 px, black/white = bits

export const MAX_REGIONS = 4;

export const TILE = 384;
export const BG_W = 160;
export const BG_H = 90;
export const MOSAIC_W = TILE + BG_W; // 544
export const MOSAIC_H = TILE; // 384

const CELL = 8;
const COLS = 16;
const ROWS = 12;
const HEADER_BITS = COLS * ROWS; // 192
export const HEADER_X = 400;
export const HEADER_Y = 112;
export const HEADER_W = COLS * CELL; // 128
export const HEADER_H = ROWS * CELL; // 96

const SYNC = 0xa5;
const Q = 1023; // positions are stored with 10 bits (1/1023 of the picture)
const GUTTER = 2; // grey border kept around every tile so neighbours never bleed into each other
export const REGION_MARGIN = 0.02; // extra picture around a marked box, so tracking lag never cuts the wound

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- header bits -------------------------------------------------------------
//
// Header layout (bytes):  SYNC | number of regions | picture aspect |
//                         5 bytes per region (x, y, w, h as 10 bits each) | CRC-8
// Unused cells are written black. 4 regions fill all 192 bits exactly.

function crc8(bytes) {
  let crc = 0;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

function pushBits(bits, value, n) {
  for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1);
}

function takeBits(bits, start, n) {
  let v = 0;
  for (let i = 0; i < n; i++) v = (v << 1) | bits[start + i];
  return v;
}

function bitsToBytes(bits) {
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(takeBits(bits, i, 8));
  return bytes;
}

export function quantizeRect(r) {
  const x = clamp(Math.round(r.x * Q), 0, Q - 1);
  const y = clamp(Math.round(r.y * Q), 0, Q - 1);
  const w = clamp(Math.round(r.w * Q), 1, Q - x);
  const h = clamp(Math.round(r.h * Q), 1, Q - y);
  return { x, y, w, h };
}

export const dequantizeRect = (q) => ({ x: q.x / Q, y: q.y / Q, w: q.w / Q, h: q.h / Q });

export const aspectToCode = (aspect) => clamp(Math.round(aspect * 64), 1, 255);

// qRects: 1 to MAX_REGIONS quantized rectangles. Returns HEADER_BITS bits.
export function packHeader(qRects, aspectCode) {
  const bits = [];
  pushBits(bits, SYNC, 8);
  pushBits(bits, qRects.length, 8);
  pushBits(bits, aspectCode, 8);
  for (const q of qRects) {
    pushBits(bits, q.x, 10);
    pushBits(bits, q.y, 10);
    pushBits(bits, q.w, 10);
    pushBits(bits, q.h, 10);
  }
  pushBits(bits, crc8(bitsToBytes(bits)), 8);
  while (bits.length < HEADER_BITS) bits.push(0);
  return bits;
}

// Returns { rects, aspectCode } or null when the sync word or checksum does not match
export function unpackHeader(bits) {
  if (bits.length < 24) return null;
  if (takeBits(bits, 0, 8) !== SYNC) return null;

  const count = takeBits(bits, 8, 8);
  if (count < 1 || count > MAX_REGIONS) return null;

  const used = 24 + 40 * count; // always a multiple of 8
  if (bits.length < used + 8) return null;
  if (crc8(bitsToBytes(bits.slice(0, used))) !== takeBits(bits, used, 8)) return null;

  const aspectCode = takeBits(bits, 16, 8);
  const rects = [];
  for (let i = 0; i < count; i++) {
    const at = 24 + 40 * i;
    const q = {
      x: takeBits(bits, at, 10),
      y: takeBits(bits, at + 10, 10),
      w: takeBits(bits, at + 20, 10),
      h: takeBits(bits, at + 30, 10),
    };
    if (q.w < 1 || q.h < 1 || q.x + q.w > Q || q.y + q.h > Q) return null;
    rects.push(dequantizeRect(q));
  }
  return { rects, aspectCode };
}

// ---- geometry shared by sender and receiver ------------------------------------

// Where each region's tile is inside the mosaic (the first region is the primary one)
export function tileLayout(n) {
  const full = TILE;
  const half = TILE / 2;
  let tiles;
  if (n <= 1) {
    tiles = [{ x: 0, y: 0, w: full, h: full }];
  } else if (n === 2) {
    tiles = [
      { x: 0, y: 0, w: half, h: full },
      { x: half, y: 0, w: half, h: full },
    ];
  } else if (n === 3) {
    tiles = [
      { x: 0, y: 0, w: full, h: half },
      { x: 0, y: half, w: half, h: half },
      { x: half, y: half, w: half, h: half },
    ];
  } else {
    tiles = [
      { x: 0, y: 0, w: half, h: half },
      { x: half, y: 0, w: half, h: half },
      { x: 0, y: half, w: half, h: half },
      { x: half, y: half, w: half, h: half },
    ];
  }
  return tiles.map((t) => ({
    x: t.x + GUTTER,
    y: t.y + GUTTER,
    w: t.w - 2 * GUTTER,
    h: t.h - 2 * GUTTER,
  }));
}

// Where a region of the given aspect ratio sits inside its tile (scaled to fit, centred)
export function fitInTile(aspect, tile) {
  let nw;
  let nh;
  if (aspect >= tile.w / tile.h) {
    nw = tile.w;
    nh = Math.max(1, Math.round(tile.w / aspect));
  } else {
    nh = tile.h;
    nw = Math.max(1, Math.round(tile.h * aspect));
  }
  return {
    ox: tile.x + Math.floor((tile.w - nw) / 2),
    oy: tile.y + Math.floor((tile.h - nh) / 2),
    nw,
    nh,
  };
}

const cropAspect = (r, aspectCode) => (r.w / r.h) * (aspectCode / 64);

export function expandRegion(box, margin = REGION_MARGIN) {
  const x0 = clamp(box.x - margin, 0, 1);
  const y0 = clamp(box.y - margin, 0, 1);
  const x1 = clamp(box.x + box.w + margin, 0, 1);
  const y1 = clamp(box.y + box.h + margin, 0, 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---- sender: build one mosaic frame ------------------------------------------

// ctx: 2D context of a MOSAIC_W x MOSAIC_H canvas. source: the camera <video> (or a canvas).
// vw/vh: camera picture size. boxes: the priority regions (fractions of the picture).
export function drawMosaic(ctx, source, vw, vh, boxes) {
  const list = (boxes ?? []).slice(0, MAX_REGIONS);
  if (list.length === 0) return;

  const aspectCode = aspectToCode(vw / vh);
  const qRects = list.map((b) => quantizeRect(expandRegion(b)));
  const tiles = tileLayout(qRects.length);

  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, MOSAIC_W, MOSAIC_H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // region tiles: each marked area at the best detail its tile allows
  qRects.forEach((q, i) => {
    const r = dequantizeRect(q);
    const fit = fitInTile(cropAspect(r, aspectCode), tiles[i]);
    ctx.drawImage(source, r.x * vw, r.y * vh, r.w * vw, r.h * vh, fit.ox, fit.oy, fit.nw, fit.nh);
  });
  // background tile: the whole picture, shrunk
  ctx.drawImage(source, 0, 0, vw, vh, TILE, 0, BG_W, BG_H);

  // header
  const bits = packHeader(qRects, aspectCode);
  for (let i = 0; i < bits.length; i++) {
    ctx.fillStyle = bits[i] ? "#ffffff" : "#000000";
    ctx.fillRect(
      HEADER_X + (i % COLS) * CELL,
      HEADER_Y + Math.floor(i / COLS) * CELL,
      CELL,
      CELL
    );
  }
}

// ---- receiver: detect a mosaic frame and rebuild the picture --------------------

// True when a video frame has the mosaic's shape (possibly scaled down by the encoder).
// Normal camera pictures have a different shape, so they are rejected immediately.
export function isMosaicShape(sw, sh) {
  return Math.abs(sw / MOSAIC_W - sh / MOSAIC_H) <= 0.02;
}

// scratch: 2D context of a HEADER_W x HEADER_H canvas.
// Returns { rects, aspectCode } for a valid mosaic frame, otherwise null.
export function readHeader(scratch, source, sw, sh) {
  if (!isMosaicShape(sw, sh)) return null;
  const s = sw / MOSAIC_W;

  scratch.imageSmoothingEnabled = true;
  scratch.drawImage(
    source,
    HEADER_X * s,
    HEADER_Y * s,
    HEADER_W * s,
    HEADER_H * s,
    0,
    0,
    HEADER_W,
    HEADER_H
  );
  const { data } = scratch.getImageData(0, 0, HEADER_W, HEADER_H);

  const bits = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      let sum = 0;
      for (let y = 2; y < 6; y++) {
        for (let x = 2; x < 6; x++) {
          const i = ((r * CELL + y) * HEADER_W + c * CELL + x) * 4;
          sum += data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        }
      }
      bits.push(sum / 16 > 128 ? 1 : 0);
    }
  }
  return unpackHeader(bits);
}

// ctx: output canvas context (outW x outH, same aspect as the camera picture)
export function composeFrame(ctx, source, sw, header, outW, outH) {
  const s = sw / MOSAIC_W;
  const tiles = tileLayout(header.rects.length);

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, TILE * s, 0, BG_W * s, BG_H * s, 0, 0, outW, outH);

  header.rects.forEach((r, i) => {
    const fit = fitInTile(cropAspect(r, header.aspectCode), tiles[i]);
    ctx.drawImage(
      source,
      fit.ox * s,
      fit.oy * s,
      fit.nw * s,
      fit.nh * s,
      r.x * outW,
      r.y * outH,
      r.w * outW,
      r.h * outH
    );
  });
}