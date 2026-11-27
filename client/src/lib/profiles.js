// Repeatable network scenarios for testing the adaptive controller.
// cap = simulated uplink in kbps, null = no limit. Every profile repeats when it ends,
// and every run is identical, so results can be compared between runs.

// small seeded random generator (same numbers every time)
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Random-looking dips and recoveries, 3 minutes long
function buildFlapping() {
  const rand = mulberry32(2024);
  const caps = [1000, 600, 300, 150, 80];
  const segments = [];
  let total = 0;
  let last = -1;
  while (total < 180) {
    let i = Math.floor(rand() * caps.length);
    if (i === last) i = (i + 1) % caps.length; // never the same value twice in a row
    last = i;
    const seconds = 5 + Math.floor(rand() * 8); // 5 to 12 seconds
    segments.push([seconds, caps[i]]);
    total += seconds;
  }
  return segments;
}

export const PROFILES = [
  { id: "manual", name: "Manual (use the slider)", segments: null },
  {
    id: "flapping",
    name: "Rural flapping (random dips)",
    segments: buildFlapping(),
  },
  {
    id: "dropout",
    name: "Short dropouts",
    segments: [
      [30, 600],
      [12, 80],
      [30, 600],
      [20, 150],
      [30, 1000],
      [10, 80],
    ],
  },
  {
    id: "degrade",
    name: "Slow degrade and recovery",
    segments: [
      [10, null],
      [10, 2000],
      [10, 1000],
      [10, 600],
      [10, 300],
      [10, 150],
      [10, 80],
      [10, 150],
      [10, 300],
      [10, 600],
      [10, 1000],
      [10, 2000],
    ],
  },
];

export const profileById = (id) => PROFILES.find((p) => p.id === id) ?? PROFILES[0];

export function profileLength(profile) {
  if (!profile.segments) return 0;
  return profile.segments.reduce((sum, [seconds]) => sum + seconds, 0);
}

// The simulated bandwidth at a given time since the profile started
export function capAt(profile, elapsedSeconds) {
  if (!profile.segments) return null;
  const total = profileLength(profile);
  let t = elapsedSeconds % total;
  for (const [seconds, cap] of profile.segments) {
    if (t < seconds) return cap;
    t -= seconds;
  }
  return profile.segments[profile.segments.length - 1][1];
}