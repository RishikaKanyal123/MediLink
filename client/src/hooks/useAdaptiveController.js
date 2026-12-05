import { useEffect, useRef, useState } from "react";
import {
  LEVELS,
  MOSAIC_FROM_LEVEL,
  nextLevel,
  pictureFor,
  videoBudgetKbps,
} from "../lib/ladder";
import { nextFallbackEstimate } from "../lib/estimator";

const INITIAL = {
  levelId: 0,
  effectiveKbps: null,
  budgetKbps: null,
  maxKbps: null,
  mosaicOn: false,
  picture: { scale: 1, fps: 30 },
  source: null, // where the bandwidth number comes from: "browser" | "inferred" | "simulated"
};

function mosaicAllowed(policy, level) {
  if (!level.video) return false;
  if (policy === "always") return true;
  if (policy === "auto") return level.id >= MOSAIC_FROM_LEVEL;
  return false;
}

async function applyToSender(pc, level, maxKbps, picture) {
  const sender = pc.getSenders().find((s) => s.track && s.track.kind === "video");
  if (!sender) return;

  const params = sender.getParameters();
  if (!params.encodings || params.encodings.length === 0) {
    params.encodings = [{}];
  }
  const enc = params.encodings[0];

  if (level.video) {
    enc.active = true;
    enc.maxBitrate = Math.round(maxKbps * 1000);
    enc.maxFramerate = picture.fps;
    enc.scaleResolutionDownBy = picture.scale;
  } else {
    enc.active = false;
  }

  await sender.setParameters(params);
}

// mosaicWanted: a region is marked and the call is live
// roiPolicy: "auto" | "always" | "off"
export default function useAdaptiveController({
  getPc,
  stats,
  capKbps,
  active,
  mosaicWanted,
  roiPolicy,
}) {
  const [state, setState] = useState(INITIAL);
  const levelRef = useRef(0);
  const upRef = useRef(0);
  const appliedRef = useRef(null);
  const busyRef = useRef(false);
  const fallbackRef = useRef(null); // inferred bandwidth, for browsers that report none
  const lastStatsRef = useRef(null);

  useEffect(() => {
    if (!active) {
      levelRef.current = 0;
      upRef.current = 0;
      appliedRef.current = null;
      fallbackRef.current = null;
      lastStatsRef.current = null;
      setState(INITIAL);
      return;
    }

    // What the real network can carry: the browser's own estimate (Chrome, Edge) or, where
    // the browser reports none, one inferred from loss and bandwidth-limit signals.
    let networkKbps = stats.availKbps;
    let source = "browser";
    if (networkKbps === null) {
      if (lastStatsRef.current !== stats) {
        fallbackRef.current = nextFallbackEstimate(fallbackRef.current, stats);
      }
      networkKbps = fallbackRef.current;
      source = "inferred";
    } else {
      fallbackRef.current = null;
    }
    lastStatsRef.current = stats;

    // Effective bandwidth = the lower of the simulated cap and the real estimate
    let effective = capKbps === null ? Infinity : capKbps;
    if (networkKbps !== null) effective = Math.min(effective, networkKbps);
    if (capKbps !== null && capKbps <= effective) source = "simulated";

    if (!Number.isFinite(effective)) return; // nothing known yet

    const budget = videoBudgetKbps(effective);
    const step = nextLevel(levelRef.current, budget, upRef.current);
    levelRef.current = step.level;
    upRef.current = step.upCount;

    const level = LEVELS[step.level];
    const mosaicOn = Boolean(mosaicWanted) && mosaicAllowed(roiPolicy, level);
    const picture = pictureFor(level.id, mosaicOn);
    const maxKbps = level.video
      ? Math.max(30, Math.min(level.ceilKbps, Math.round(budget)))
      : 0;

    setState({
      levelId: level.id,
      effectiveKbps: Math.round(effective),
      budgetKbps: Math.round(budget),
      maxKbps,
      mosaicOn,
      picture,
      source,
    });

    // Only touch the encoder when something meaningful changed
    const last = appliedRef.current;
    const changed =
      !last ||
      last.levelId !== level.id ||
      last.mosaicOn !== mosaicOn ||
      Math.abs(maxKbps - last.maxKbps) > Math.max(30, last.maxKbps * 0.1);

    if (!changed || busyRef.current) return;
    const pc = getPc();
    if (!pc) return;

    busyRef.current = true;
    applyToSender(pc, level, maxKbps, picture)
      .then(() => {
        appliedRef.current = { levelId: level.id, mosaicOn, maxKbps };
      })
      .catch((err) => console.error("could not apply quality level:", err))
      .finally(() => {
        busyRef.current = false;
      });
  }, [stats, capKbps, active, getPc, mosaicWanted, roiPolicy]);

  return state;
}