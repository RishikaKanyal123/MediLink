// Quality ladder for the adaptive controller.
// All numbers are starting values. We tune them later from measurements.

export const AUDIO_RESERVE_KBPS = 40; // always kept free for audio
export const SAFETY_FACTOR = 0.8; // plan to use at most 80% of the link
export const UP_MARGIN = 1.25; // need 25% headroom before moving up
export const UP_SECONDS = 5; // ...held for this many seconds in a row

export const LEVELS = [
  { id: 0, name: "HD", minKbps: 1100, ceilKbps: 2500, scale: 1, fps: 30, video: true },
  { id: 1, name: "Standard", minKbps: 600, ceilKbps: 1100, scale: 1.5, fps: 25, video: true },
  { id: 2, name: "Low", minKbps: 300, ceilKbps: 600, scale: 2, fps: 15, video: true },
  { id: 3, name: "Very low", minKbps: 80, ceilKbps: 300, scale: 4, fps: 10, video: true },
  { id: 4, name: "Audio only", minKbps: 0, ceilKbps: 0, scale: 1, fps: 0, video: false },
];

// Bandwidth left for video after keeping audio and a safety margin
export function videoBudgetKbps(effectiveKbps) {
  return Math.max(0, effectiveKbps * SAFETY_FACTOR - AUDIO_RESERVE_KBPS);
}

// Best level that a given video budget can support
export function levelForBudget(budgetKbps) {
  for (const level of LEVELS) {
    if (budgetKbps >= level.minKbps) return level;
  }
  return LEVELS[LEVELS.length - 1];
}

// Decide the next level. Down is immediate, up is slow and needs headroom.
export function nextLevel(current, budgetKbps, upCount) {
  const target = levelForBudget(budgetKbps);

  if (target.id > current) {
    return { level: target.id, upCount: 0 };
  }

  if (target.id < current) {
    const candidate = LEVELS[current - 1];
    if (budgetKbps >= candidate.minKbps * UP_MARGIN) {
      const count = upCount + 1;
      if (count >= UP_SECONDS) return { level: current - 1, upCount: 0 };
      return { level: current, upCount: count };
    }
  }

  return { level: current, upCount: 0 };
}


// ---- Region mosaic (Step 8) ----

// From this level downward (less bandwidth) a marked region is sent as a mosaic.
// Above it there is enough bandwidth to send the whole picture sharply.
export const MOSAIC_FROM_LEVEL = 2;

// Frame rate per level when sending the mosaic (its picture is already small)
const MOSAIC_FPS = [30, 25, 15, 10, 0];

// Picture settings for a level, with or without the mosaic
export function pictureFor(levelId, mosaicOn) {
  const level = LEVELS[levelId];
  if (mosaicOn) return { scale: 1, fps: MOSAIC_FPS[levelId] };
  return { scale: level.scale, fps: level.fps };
}