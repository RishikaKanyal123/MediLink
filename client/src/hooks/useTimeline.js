import { useEffect, useRef, useState } from "react";
import { LEVELS } from "../lib/ladder";

const fmtCap = (cap) => (cap === null ? "no limit" : `${cap} kbps`);

// Keeps a short log of what the controller did, with seconds since the call went live.
export default function useTimeline({ active, levelId, mosaicOn, capKbps }) {
  const [events, setEvents] = useState([]);
  const startRef = useRef(null);
  const lastRef = useRef({});

  useEffect(() => {
    if (!active) {
      startRef.current = null;
      lastRef.current = {};
      setEvents([]);
      return;
    }
    if (startRef.current === null) startRef.current = performance.now();

    const t = Math.round((performance.now() - startRef.current) / 1000);
    const last = lastRef.current;
    const parts = [];

    if (last.capKbps !== undefined && last.capKbps !== capKbps) {
      parts.push(`link ${fmtCap(last.capKbps)} to ${fmtCap(capKbps)}`);
    }
    if (last.levelId !== undefined && last.levelId !== levelId) {
      parts.push(`${LEVELS[last.levelId].name} to ${LEVELS[levelId].name}`);
    }
    if (last.mosaicOn !== undefined && last.mosaicOn !== mosaicOn) {
      parts.push(mosaicOn ? "region mosaic on" : "region mosaic off");
    }

    lastRef.current = { capKbps, levelId, mosaicOn };
    if (parts.length > 0) {
      setEvents((prev) => [{ t, text: parts.join(", ") }, ...prev].slice(0, 12));
    }
  }, [active, levelId, mosaicOn, capKbps]);

  return events;
}