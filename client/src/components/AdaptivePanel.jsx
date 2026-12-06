import { LEVELS } from "../lib/ladder";
import { MOSAIC_H, MOSAIC_W } from "../lib/mosaic";
import { PROFILES } from "../lib/profiles";

const STEPS = [null, 2000, 1000, 600, 300, 150, 80];
const SOURCE_LABEL = {
  browser: "Measured by the browser",
  inferred: "Inferred (loss and limit signals)",
  simulated: "Simulated cap (slider or scenario)",
};

const show = (v, unit = "") => (v === null || v === undefined ? "–" : `${v}${unit}`);

export default function AdaptivePanel({
  capKbps,
  onCapChange,
  adaptive,
  roiPolicy,
  onPolicyChange,
  regionCount,
  profileId,
  onProfileChange,
  profileRunning,
  onProfileRunningChange,
  profileElapsed,
  timeline,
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
 else if (regionCount === 0) regionMode = "Waiting for a marked region";
  else if (adaptive.mosaicOn) {
    regionMode = `Active: ${regionCount === 1 ? "region" : `${regionCount} regions`} in high detail`;
  }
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
          disabled={profileRunning}
          onChange={(e) => onCapChange(STEPS[Number(e.target.value)])}
        />
        <div className="sim-scale">
          <span>No limit</span>
          <span>80 kbps</span>
        </div>
      </div>

      <div className="field-inline">
        <label htmlFor="profile">Network scenario</label>
        <select
          id="profile"
          value={profileId}
          disabled={profileRunning}
          onChange={(e) => onProfileChange(e.target.value)}
        >
          {PROFILES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>

      {profileId !== "manual" && (
        <div className="profile-run">
          <button
            className="btn"
            onClick={() => onProfileRunningChange(!profileRunning)}
          >
            {profileRunning ? "Stop scenario" : "Start scenario"}
          </button>
          {profileRunning && <span className="muted">running for {profileElapsed}s</span>}
        </div>
      )}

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

      {adaptive.probing && (
        <div className="stat-row">
          <span>Recovery</span>
          <span>Testing a better level</span>
        </div>
      )}
      <div className="stat-row">
        <span>Estimate source</span>
        <span>{adaptive.source ? SOURCE_LABEL[adaptive.source] : "–"}</span>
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

      {timeline.length > 0 && (
        <div className="timeline">
          <h4>Recent changes</h4>
          <ul>
            {timeline.map((e, i) => (
              <li key={`${e.t}-${i}`}>
                <span>{e.t}s</span> {e.text}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}