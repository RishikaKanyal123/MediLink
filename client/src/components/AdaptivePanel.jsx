import { LEVELS } from "../lib/ladder";
import { MOSAIC_H, MOSAIC_W } from "../lib/mosaic";

const STEPS = [null, 2000, 1000, 600, 300, 150, 80];

const show = (v, unit = "") => (v === null || v === undefined ? "–" : `${v}${unit}`);

export default function AdaptivePanel({
  capKbps,
  onCapChange,
  adaptive,
  roiPolicy,
  onPolicyChange,
  hasRegion,
}) {
  const level = LEVELS[adaptive.levelId];
  const index = STEPS.indexOf(capKbps);
  const { scale, fps } = adaptive.picture;

  let picture;
  if (!level.video) {
    picture = "Video off";
  } else if (adaptive.mosaicOn) {
    picture = `Region mosaic ${MOSAIC_W}x${MOSAIC_H} @ ${fps} fps`;
  } else {
    picture = `${Math.round(1280 / scale)}x${Math.round(720 / scale)} @ ${fps} fps`;
  }

  let regionMode;
  if (roiPolicy === "off") regionMode = "Off";
  else if (!hasRegion) regionMode = "Waiting for a marked region";
  else if (adaptive.mosaicOn) regionMode = "Active: region in high detail";
  else regionMode = "Standby: full picture";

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

      <div className="field-inline">
        <label htmlFor="policy">Region priority</label>
        <select
          id="policy"
          value={roiPolicy}
          onChange={(e) => onPolicyChange(e.target.value)}
        >
          <option value="auto">Auto (when bandwidth is low)</option>
          <option value="always">Always on</option>
          <option value="off">Off</option>
        </select>
      </div>

      <div className="stat-row">
        <span>Mode</span>
        <span className="mode-pill">{level.name}</span>
      </div>
      <div className="stat-row">
        <span>Region mode</span>
        <span>{regionMode}</span>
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