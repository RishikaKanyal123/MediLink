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



// ---- Recovering after a low point (Step 16) ----
//
// The browser's bandwidth estimate can only grow when we actually send enough data to
// measure. After a dip the controller sends little (or no) video, so the estimate stays
// low and, left alone, the call would stay at the low level for ever, even on a good link.
// The fix: after a calm spell, TRY the next better level for a few seconds. The extra data
// lets the browser measure again. If the estimate then supports the better level we keep it,
// otherwise we go back and wait longer before the next try.

export const PROBE_AFTER = 12; // calm seconds before the first try
export const PROBE_HOLD = 6; // seconds a try lasts
export const PROBE_MAX_WAIT = 60; // the wait doubles after each failed try, up to this
export const PROBE_MAX_EXTENSIONS = 4; // a try that is still improving may continue this many times

export const INITIAL_CONTROL = {
  level: 0,
  upCount: 0, // seconds of headroom counted towards a normal step up
  calm: 0, // seconds without any change
  probeLeft: 0, // seconds left of a try (0 = no try running)
  probeFrom: null, // the level we came from, to return to if the try fails
  probeBudget: 0, // the video budget when this stretch of the try began
  extensions: 0, // how many times the try was extended because the estimate kept rising
  failures: 0, // failed tries in a row
};

// state: the previous control state. budgetKbps: bandwidth left for video.
// tick: true when a new once-a-second measurement has arrived (counters only move then).
// canProbe: allowed to try better levels (real network, not already losing packets).
export function stepControl(state, budgetKbps, { tick = true, canProbe = false } = {}) {
  const target = levelForBudget(budgetKbps);

  // A try of a better level is running
  if (state.probeLeft > 0) {
    if (target.id > state.probeFrom) {
      // the link is worse than before the try: give up and go where the estimate allows
      return { ...INITIAL_CONTROL, level: target.id, failures: state.failures + 1 };
    }
    if (!tick) return state;
    const left = state.probeLeft - 1;
    if (left > 0) return { ...state, probeLeft: left };
    if (target.id <= state.level) {
      return { ...INITIAL_CONTROL, level: state.level }; // success: keep the better level
    }
    // Not there yet. The browser's estimate only grows about 8% a second, so if it is still
    // rising clearly, let the try continue instead of giving up too early.
    const rising = budgetKbps >= state.probeBudget * 1.15 + 5;
    if (rising && state.extensions < PROBE_MAX_EXTENSIONS) {
      return {
        ...state,
        probeLeft: PROBE_HOLD,
        probeBudget: budgetKbps,
        extensions: state.extensions + 1,
      };
    }
    return { ...INITIAL_CONTROL, level: state.probeFrom, failures: state.failures + 1 };
  }

  // Normal rules: down at once, up slowly with headroom
  const step = nextLevel(state.level, budgetKbps, state.upCount);
  if (step.level !== state.level) {
    const wentUp = step.level < state.level;
    return {
      ...state,
      level: step.level,
      upCount: 0,
      calm: 0,
      failures: wentUp ? 0 : state.failures,
    };
  }
  if (!tick) return state;

  const calm = state.calm + 1;
  const wait = Math.min(PROBE_MAX_WAIT, PROBE_AFTER * 2 ** state.failures);
  if (canProbe && state.level > 0 && calm >= wait) {
    return {
      ...state,
      level: state.level - 1,
      upCount: 0,
      calm: 0,
      probeLeft: PROBE_HOLD,
      probeFrom: state.level,
      probeBudget: budgetKbps,
      extensions: 0,
    };
  }
  return { ...state, upCount: step.upCount, calm };
}