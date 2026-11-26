import { useEffect, useRef, useState } from "react";
import { LEVELS, videoBudgetKbps, nextLevel } from "../lib/ladder";

const INITIAL = {
  levelId: 0,
  effectiveKbps: null,
  budgetKbps: null,
  maxKbps: null,
};

async function applyToSender(pc, level, maxKbps) {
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
    enc.maxFramerate = level.fps;
    enc.scaleResolutionDownBy = level.scale;
  } else {
    enc.active = false;
  }

  await sender.setParameters(params);
}

export default function useAdaptiveController({ getPc, stats, capKbps, active }) {
  const [state, setState] = useState(INITIAL);
  const levelRef = useRef(0);
  const upRef = useRef(0);
  const appliedRef = useRef(null);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!active) {
      levelRef.current = 0;
      upRef.current = 0;
      appliedRef.current = null;
      setState(INITIAL);
      return;
    }

    // Effective bandwidth = the lower of the simulated cap and the browser's estimate
    let effective = capKbps === null ? Infinity : capKbps;
    if (stats.availKbps !== null) {
      effective = Math.min(effective, stats.availKbps);
    }
    if (!Number.isFinite(effective)) return; // nothing known yet

    const budget = videoBudgetKbps(effective);
    const step = nextLevel(levelRef.current, budget, upRef.current);
    levelRef.current = step.level;
    upRef.current = step.upCount;

    const level = LEVELS[step.level];
    const maxKbps = level.video
      ? Math.max(30, Math.min(level.ceilKbps, Math.round(budget)))
      : 0;

    setState({
      levelId: level.id,
      effectiveKbps: Math.round(effective),
      budgetKbps: Math.round(budget),
      maxKbps,
    });

    // Only touch the encoder when something meaningful changed
    const last = appliedRef.current;
    const changed =
      !last ||
      last.levelId !== level.id ||
      Math.abs(maxKbps - last.maxKbps) > Math.max(30, last.maxKbps * 0.1);

    if (!changed || busyRef.current) return;
    const pc = getPc();
    if (!pc) return;

    busyRef.current = true;
    applyToSender(pc, level, maxKbps)
      .then(() => {
        appliedRef.current = { levelId: level.id, maxKbps };
      })
      .catch((err) => console.error("could not apply quality level:", err))
      .finally(() => {
        busyRef.current = false;
      });
  }, [stats, capKbps, active, getPc]);

  return state;
}