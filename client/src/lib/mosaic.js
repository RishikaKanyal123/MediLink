// "Region mosaic": one small video that carries
//   [ region tile at high detail | tiny background tile | header with the region's position ]
// The receiver rebuilds the full picture from it. Because everything travels in the same
// frame, the region and the background always match, even when packets are delayed or lost.
//
// Layout (in pixels, before any encoder down-scaling):
//   0..383   x 0..383   region tile (the marked area, scaled to fit, centred on grey)
//   384..543 x 0..89    background tile (the whole camera picture, shrunk)
//   400..527 x 112..143 header: 16 x 4 cells of 8 px, black/white = bits

export const TILE = 384;
export const BG_W = 160;
export const BG_H = 90;
export const MOSAIC_W = TILE + BG_W; // 544
export const MOSAIC_H = TILE; // 384

const CELL = 8;
const COLS = 16;
const ROWS = 4;
export const HEADER_X = 400;
export const HEADER_Y = 112;
export const HEADER_W = COLS * CELL; // 128
export const HEADER_H = ROWS * CELL; // 32

const SYNC = 0xa5;
const Q = 1023; // positions are stored with 10 bits (1/1023 of the picture)
export const REGION_MARGIN = 0.02; // extra picture around the marked box, so tracking lag never cuts the wound

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---- header bits -------------------------------------------------------------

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

export function packHeader(q, aspectCode) {
  const bits = [];
  pushBits(bits, SYNC, 8);
  pushBits(bits, q.x, 10);
  pushBits(bits, q.y, 10);
  pushBits(bits, q.w, 10);
  pushBits(bits, q.h, 10);
  pushBits(bits, aspectCode, 8);
  pushBits(bits, crc8(bitsToBytes(bits)), 8);
  return bits; // 64 bits
}

// Returns { rect, aspectCode } or null when the sync word or checksum does not match
export function unpackHeader(bits) {
  if (bits.length < 64) return null;
  const bytes = bitsToBytes(bits.slice(0, 56));
  if (bytes[0] !== SYNC) return null;
  if (crc8(bytes) !== takeBits(bits, 56, 8)) return null;
  const q = {
    x: takeBits(bits, 8, 10),
    y: takeBits(bits, 18, 10),
    w: takeBits(bits, 28, 10),
    h: takeBits(bits, 38, 10),
  };
  if (q.w < 1 || q.h < 1 || q.x + q.w > Q || q.y + q.h > Q) return null;
  return { rect: dequantizeRect(q), aspectCode: takeBits(bits, 48, 8) };
}

// ---- geometry shared by sender and receiver ------------------------------------

// Where the region sits inside its tile (scaled to fit, centred)
export function fitInTile(aspect, tile = TILE) {
  let nw;
  let nh;
  if (aspect >= 1) {
    nw = tile;
    nh = Math.max(1, Math.round(tile / aspect));
  } else {
    nh = tile;
    nw = Math.max(1, Math.round(tile * aspect));
  }
  return { ox: Math.floor((tile - nw) / 2), oy: Math.floor((tile - nh) / 2), nw, nh };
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
// vw/vh: camera picture size. box: the priority region (fractions of the picture).
export function drawMosaic(ctx, source, vw, vh, box) {
  const aspectCode = aspectToCode(vw / vh);
  const q = quantizeRect(expandRegion(box));
  const r = dequantizeRect(q);
  const fit = fitInTile(cropAspect(r, aspectCode));

  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, MOSAIC_W, MOSAIC_H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  // region tile: the marked area at full detail
  ctx.drawImage(source, r.x * vw, r.y * vh, r.w * vw, r.h * vh, fit.ox, fit.oy, fit.nw, fit.nh);
  // background tile: the whole picture, shrunk
  ctx.drawImage(source, 0, 0, vw, vh, TILE, 0, BG_W, BG_H);

  // header
  const bits = packHeader(q, aspectCode);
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
// Returns { rect, aspectCode } for a valid mosaic frame, otherwise null.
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
  const r = header.rect;
  const fit = fitInTile(cropAspect(r, header.aspectCode));

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, TILE * s, 0, BG_W * s, BG_H * s, 0, 0, outW, outH);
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
}