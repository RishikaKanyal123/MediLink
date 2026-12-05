import { useEffect, useRef, useState } from "react";

const EMPTY = {
  outVideoKbps: null,
  outAudioKbps: null,
  outRes: null,
  outFps: null,
  qualityLimit: null,
  codec: null,
  inVideoKbps: null,
  inAudioKbps: null,
  inRes: null,
  inFps: null,
  lossPct: null,
  outLossPct: null,
  jitterMs: null,
  rttMs: null,
  availKbps: null,
  pathType: null,
};

const PATH_LABEL = {
  host: "Direct (same network)",
  srflx: "Direct (via STUN)",
  prflx: "Direct (via STUN)",
  relay: "Relayed (TURN)",
};

export default function useStats(getPc, active) {
  const [stats, setStats] = useState(EMPTY);
  const prevRef = useRef(null);

  useEffect(() => {
    if (!active) {
      prevRef.current = null;
      setStats(EMPTY);
      return undefined;
    }

    let stopped = false;

    async function poll() {
      const pc = getPc();
      if (!pc) return;

      let report;
      try {
        report = await pc.getStats();
      } catch {
        return;
      }
      if (stopped) return;

      const byId = {};
      report.forEach((r) => {
        byId[r.id] = r;
      });

      const now = performance.now();
      const totals = {
        outVideo: 0,
        outAudio: 0,
        inVideo: 0,
        inAudio: 0,
        lost: 0,
        received: 0,
      };
      const next = { ...EMPTY };

      report.forEach((r) => {
        if (r.type === "outbound-rtp") {
          if (r.kind === "video") {
            totals.outVideo += r.bytesSent || 0;
            if (r.framesPerSecond != null) next.outFps = r.framesPerSecond;
            if (r.frameWidth) next.outRes = `${r.frameWidth}x${r.frameHeight}`;
            next.qualityLimit = r.qualityLimitationReason || "none";
            const codec = byId[r.codecId];
            if (codec?.mimeType) next.codec = codec.mimeType.replace("video/", "");
          } else if (r.kind === "audio") {
            totals.outAudio += r.bytesSent || 0;
          }

           } else if (r.type === "remote-inbound-rtp") {
          // What the OTHER side says about the video I send (loss of my packets)
          if (r.kind === "video" && r.fractionLost != null) {
           next.outLossPct = r.fractionLost * 100;
          }

        } else if (r.type === "inbound-rtp") {
          if (r.kind === "video") {
            totals.inVideo += r.bytesReceived || 0;
            totals.lost += r.packetsLost || 0;
            totals.received += r.packetsReceived || 0;
            if (r.framesPerSecond != null) next.inFps = r.framesPerSecond;
            if (r.frameWidth) next.inRes = `${r.frameWidth}x${r.frameHeight}`;
            if (r.jitter != null) next.jitterMs = r.jitter * 1000;
          } else if (r.kind === "audio") {
            totals.inAudio += r.bytesReceived || 0;
          }
        }
      });

      // Selected network path (RTT, bandwidth estimate, direct vs relayed)
      let pair = null;
      report.forEach((r) => {
        if (r.type === "transport" && r.selectedCandidatePairId) {
          pair = byId[r.selectedCandidatePairId] || pair;
        }
      });
      if (!pair) {
        report.forEach((r) => {
          if (
            r.type === "candidate-pair" &&
            r.state === "succeeded" &&
            (r.nominated || r.selected)
          ) {
            pair = r;
          }
        });
      }
      if (pair) {
        if (pair.currentRoundTripTime != null) {
          next.rttMs = pair.currentRoundTripTime * 1000;
        }
        if (pair.availableOutgoingBitrate != null) {
          next.availKbps = pair.availableOutgoingBitrate / 1000;
        }
        const local = byId[pair.localCandidateId];
        if (local?.candidateType) {
          next.pathType = PATH_LABEL[local.candidateType] || local.candidateType;
        }
      }

      // Rates need the previous sample
      const prev = prevRef.current;
      if (prev) {
        const dtMs = now - prev.t;
        if (dtMs > 0) {
          const kbps = (curr, old) => Math.max(0, ((curr - old) * 8) / dtMs);
          next.outVideoKbps = kbps(totals.outVideo, prev.totals.outVideo);
          next.outAudioKbps = kbps(totals.outAudio, prev.totals.outAudio);
          next.inVideoKbps = kbps(totals.inVideo, prev.totals.inVideo);
          next.inAudioKbps = kbps(totals.inAudio, prev.totals.inAudio);

          const lostDelta = Math.max(0, totals.lost - prev.totals.lost);
          const recvDelta = Math.max(0, totals.received - prev.totals.received);
          const all = lostDelta + recvDelta;
          next.lossPct = all > 0 ? (lostDelta / all) * 100 : 0;
        }
      }
      prevRef.current = { t: now, totals };

      setStats(next);
    }

    const id = setInterval(poll, 1000);
    return () => {
      stopped = true;
      clearInterval(id);
    };
  }, [getPc, active]);

  return stats;
}