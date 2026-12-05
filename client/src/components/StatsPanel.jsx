const fmt = (value, digits = 0, unit = "") =>
  value === null || value === undefined || Number.isNaN(value)
    ? "–"
    : `${value.toFixed(digits)}${unit}`;

function Row({ label, value }) {
  return (
    <div className="stat-row">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

export default function StatsPanel({ stats, iceInfo }) {
  const s = stats;

  return (
    <div className="stats">
      <h3>Live call statistics</h3>
      <div className="stats-grid">
        <div className="stats-group">
          <h4>Sending</h4>
          <Row label="Video bitrate" value={fmt(s.outVideoKbps, 0, " kbps")} />
          <Row label="Audio bitrate" value={fmt(s.outAudioKbps, 0, " kbps")} />
          <Row label="Resolution" value={s.outRes ?? "–"} />
          <Row label="Frame rate" value={fmt(s.outFps, 0, " fps")} />
          <Row label="Limited by" value={s.qualityLimit ?? "–"} />
          <Row label="Codec" value={s.codec ?? "–"} />
          <Row label="Loss seen by peer" value={fmt(s.outLossPct, 1, " %")} />
        </div>

        <div className="stats-group">
          <h4>Receiving</h4>
          <Row label="Video bitrate" value={fmt(s.inVideoKbps, 0, " kbps")} />
          <Row label="Audio bitrate" value={fmt(s.inAudioKbps, 0, " kbps")} />
          <Row label="Resolution" value={s.inRes ?? "–"} />
          <Row label="Frame rate" value={fmt(s.inFps, 0, " fps")} />
          <Row label="Packet loss" value={fmt(s.lossPct, 1, " %")} />
          <Row label="Jitter" value={fmt(s.jitterMs, 1, " ms")} />
        </div>

        <div className="stats-group">
          <h4>Network</h4>
          <Row label="Round-trip time" value={fmt(s.rttMs, 0, " ms")} />
          <Row label="Est. bandwidth" value={fmt(s.availKbps, 0, " kbps")} />
          <Row label="Path" value={s.pathType ?? "–"} />
          <Row
            label="TURN relay"
            value={iceInfo ? (iceInfo.hasTurn ? "Available" : "Not set up") : "–"}
          />
        </div>
      </div>
    </div>
  );
}