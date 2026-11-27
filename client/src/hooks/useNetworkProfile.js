import { useEffect, useState } from "react";
import { capAt, profileById } from "../lib/profiles";

// While running, sets the simulated bandwidth from the chosen scenario twice a second.
// Returns the seconds since the scenario started.
export default function useNetworkProfile({ profileId, running, onCap }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const profile = profileById(profileId);
    if (!running || !profile.segments) {
      setElapsed(0);
      return undefined;
    }

    const start = performance.now();
    let lastCap; // undefined, so the first value is always applied

    function tick() {
      const seconds = (performance.now() - start) / 1000;
      const cap = capAt(profile, seconds);
      if (cap !== lastCap) {
        lastCap = cap;
        onCap(cap);
      }
      setElapsed(Math.floor(seconds));
    }

    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [profileId, running, onCap]);

  return elapsed;
}