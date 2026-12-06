import { useEffect, useRef, useState } from "react";
import {
  INITIAL_CONTROL,
  LEVELS,
  MOSAIC_FROM_LEVEL,
  pictureFor,
  stepControl,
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
  probing: false, // true while a better level is being tried out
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
  const ctrlRef = useRef(INITIAL_CONTROL);
  const appliedRef = useRef(null);
  const busyRef = useRef(false);
  const fallbackRef = useRef(null); // inferred bandwidth, for browsers that report none
  const lastStatsRef = useRef(null);

  useEffect(() => {
    if (!active) {
      ctrlRef.current = INITIAL_CONTROL;
      appliedRef.current = null;
      fallbackRef.current = null;
      lastStatsRef.current = null;
      setState(INITIAL);
      return;
    }

    // What the real network can carry: the browser's own estimate (Chrome, Edge) or, where
    // the browser reports none, one inferred from loss and bandwidth-limit signals.
    const fresh = lastStatsRef.current !== stats; // a new once-a-second measurement arrived
    let networkKbps = stats.availKbps;
    let source = "browser";
    if (networkKbps === null) {
      if (fresh) {
        fallbackRef.current = nextFallbackEstimate(fallbackRef.current, stats);
      }
      networkKbps = fallbackRef.current;
      source = "inferred";
    } else {
      fallbackRef.current = null;
    }
    lastStatsRef.current = stats;

        // A simulated limit (slider or scenario) is a controlled experiment, so it is used exactly
    // as set. The real estimate is ignored then: it sinks whenever we send little, which would
    // push the call to audio-only even though the test asked for, say, 150 kbps.
    // Without a simulated limit the real estimate decides.
    let effective = networkKbps ?? Infinity;
    if (capKbps !== null) {
      effective = capKbps;
      source = "simulated";
    }
    if (!Number.isFinite(effective)) return; // nothing known yet
    const budget = videoBudgetKbps(effective);
  
    // On the real network the browser measures only what we send, so after a dip we must
    // try better levels from time to time (see stepControl). Not while a simulated limit is on.
    const canProbe = capKbps === null && (stats.outLossPct ?? 0) < 5;
    const next = stepControl(ctrlRef.current, budget, { tick: fresh, canProbe });
    ctrlRef.current = next;

    const level = LEVELS[next.level];
    const mosaicOn = Boolean(mosaicWanted) && mosaicAllowed(roiPolicy, level);
    const picture = pictureFor(level.id, mosaicOn);

    // With a simulated limit the encoder is held to the budget. On the real network it is only
    // held to the level's ceiling: the browser itself never sends more than the link allows,
    // and holding it lower would stop its estimate from ever recovering.
    let maxKbps = 0;
    if (level.video) {
      maxKbps =
        capKbps === null
          ? level.ceilKbps
          : Math.max(30, Math.min(level.ceilKbps, Math.round(budget)));
    }

    setState({
      levelId: level.id,
      effectiveKbps: Math.round(effective),
      budgetKbps: Math.round(budget),
      maxKbps,
      mosaicOn,
      picture,
      source,
      probing: next.probeLeft > 0,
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