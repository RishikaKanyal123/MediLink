export default function RecordingPanel({ log }) {
  return (
    <div className="recorder">
      <h3>Record this call (for the results)</h3>
      <div className="field-inline">
        <label htmlFor="rec-label">Test name</label>
        <input
          id="rec-label"
          type="text"
          value={log.label}
          disabled={log.recording}
          onChange={(e) => log.setLabel(e.target.value)}
          placeholder="e.g. phone-4g-2regions"
        />
      </div>
      <div className="controls">
        {log.recording ? (
          <button className="btn" onClick={log.stop}>
            Stop recording
          </button>
        ) : (
          <button className="btn" onClick={log.start}>
            Start recording
          </button>
        )}
        <button className="btn" onClick={log.download} disabled={log.rowCount === 0}>
          Download CSV
        </button>
      </div>
      <p className="muted">
        {log.recording
          ? `Recording... ${log.rowCount} seconds saved`
          : log.rowCount > 0
            ? `${log.rowCount} seconds recorded. Download the file, then start again for the next test.`
            : "One row is saved every second. The file stays on your computer."}
      </p>
    </div>
  );
}