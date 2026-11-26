import { LEVELS } from "../lib/ladder";

const STEPS = [null, 2000, 1000, 600, 300, 150, 80];

const show = (v, unit = "") => (v === null || v === undefined ? "–" : `${v}${unit}`);

export default function AdaptivePanel({ capKbps, onCapChange, adaptive }) {
  const level = LEVELS[adaptive.levelId];
  const index = STEPS.indexOf(capKbps);

  const picture = level.video
    ? `${Math.round(1280 / level.scale)}x${Math.round(720 / level.scale)} @ ${level.fps} fps`
    : "Video off";

  return (
    <div className="adaptive">
      <h3>Adaptive controller</h3>

      <div className="sim">
        <label htmlFor="cap">
          Simulate my uplink bandwidth:{" "}
          <strong>{capKbps === null ? "No limit" : `${capKbps} kbps`}</strong>
        </label>
        <input
          id="cap"
          type="range"
          min="0"
          max={STEPS.length - 1}
          step="1"
          value={index}
          onChange={(e) => onCapChange(STEPS[Number(e.target.value)])}
        />
        <div className="sim-scale">
          <span>No limit</span>
          <span>80 kbps</span>
        </div>
      </div>

      <div className="stat-row">
        <span>Mode</span>
        <span className="mode-pill">{level.name}</span>
      </div>
      <div className="stat-row">
        <span>Link estimate</span>
        <span>{show(adaptive.effectiveKbps, " kbps")}</span>
      </div>
      <div className="stat-row">
        <span>Video budget</span>
        <span>{show(adaptive.budgetKbps, " kbps")}</span>
      </div>
      <div className="stat-row">
        <span>Video limit set</span>
        <span>{show(adaptive.maxKbps, " kbps")}</span>
      </div>
      <div className="stat-row">
        <span>Target picture</span>
        <span>{picture}</span>
      </div>
    </div>
  );
}