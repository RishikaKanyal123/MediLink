import { useCallback, useEffect, useRef, useState } from "react";

const COLUMNS = [
  "seconds",
  "time",
  "label",
  "region_priority_policy",
  "regions_active",
  "mode",
  "region_mosaic_on",
  "link_estimate_kbps",
  "estimate_source",
  "simulated_cap_kbps",
  "video_budget_kbps",
  "send_video_kbps",
  "send_audio_kbps",
  "send_resolution",
  "send_fps",
  "send_limited_by",
  "loss_seen_by_peer_pct",
  "recv_video_kbps",
  "recv_audio_kbps",
  "recv_resolution",
  "recv_fps",
  "recv_loss_pct",
  "jitter_ms",
  "rtt_ms",
  "browser_bandwidth_kbps",
  "path",
];

const LEVEL_NAMES = ["HD", "Standard", "Low", "Very low", "Audio only"];

const num = (v, digits = 0) =>
  v === null || v === undefined || Number.isNaN(v) ? "" : Number(v.toFixed(digits));

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Records one row per second while recording, and offers the rows as a CSV file.
// Everything stays in the browser; nothing is uploaded.
export default function useSessionLog({ stats, adaptive, capKbps, regionCount, roiPolicy }) {
  const [recording, setRecording] = useState(false);
  const [rowCount, setRowCount] = useState(0);
  const [label, setLabel] = useState("");
  const rowsRef = useRef([]);
  const startRef = useRef(0);
  const latest = useRef({});

  useEffect(() => {
    latest.current = { stats, adaptive, capKbps, regionCount, roiPolicy, label };
  });

  useEffect(() => {
    if (!recording) return undefined;

    const id = setInterval(() => {
      const { stats: s, adaptive: a, capKbps: cap, regionCount: n, roiPolicy: policy, label: tag } =
        latest.current;
      const seconds = Math.round((performance.now() - startRef.current) / 1000);

      rowsRef.current.push([
        seconds,
        new Date().toISOString(),
        tag,
        policy,
        n,
        LEVEL_NAMES[a.levelId] ?? "",
        a.mosaicOn ? 1 : 0,
        num(a.effectiveKbps),
        a.source ?? "",
        cap === null ? "" : cap,
        num(a.budgetKbps),
        num(s.outVideoKbps),
        num(s.outAudioKbps),
        s.outRes ?? "",
        num(s.outFps),
        s.qualityLimit ?? "",
        num(s.outLossPct, 1),
        num(s.inVideoKbps),
        num(s.inAudioKbps),
        s.inRes ?? "",
        num(s.inFps),
        num(s.lossPct, 1),
        num(s.jitterMs, 1),
        num(s.rttMs),
        num(s.availKbps),
        s.pathType ?? "",
      ]);
      setRowCount(rowsRef.current.length);
    }, 1000);

    return () => clearInterval(id);
  }, [recording]);

  const start = useCallback(() => {
    rowsRef.current = [];
    startRef.current = performance.now();
    setRowCount(0);
    setRecording(true);
  }, []);

  const stop = useCallback(() => setRecording(false), []);

  const download = useCallback(() => {
    const lines = [COLUMNS, ...rowsRef.current].map((row) => row.map(csvCell).join(","));
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    link.href = url;
    link.download = `medilink-session-${stamp}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }, []);

  return { recording, rowCount, label, setLabel, start, stop, download };
}