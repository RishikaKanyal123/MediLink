import { useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import useLocalMedia from "../hooks/useLocalMedia";
import useWebRTC from "../hooks/useWebRTC";
import useStats from "../hooks/useStats";
import useAdaptiveController from "../hooks/useAdaptiveController";
import useRegionTracker from "../hooks/useRegionTracker";
import useRoiSender from "../hooks/useRoiSender";
import useRemoteRender from "../hooks/useRemoteRender";
import useNetworkProfile from "../hooks/useNetworkProfile";
import useTimeline from "../hooks/useTimeline";
import AdaptivePanel from "./AdaptivePanel";
import StatsPanel from "./StatsPanel";
import RoiOverlay from "./RoiOverlay";
import RecordingPanel from "./RecordingPanel";
import Chat from "./Chat";
import useSessionLog from "../hooks/useSessionLog";
import { MAX_REGIONS } from "../lib/mosaic";
import { newRegionId } from "../lib/ids";

const ROLE_LABEL = {
  "health-worker": "Health Worker",
  doctor: "Doctor",
};

const CONNECTION_LABEL = {
  new: "Setting up video...",
  connecting: "Connecting...",
  connected: "Live",
  disconnected: "Reconnecting...",
  failed: "Connection failed",
  closed: "Call closed",
};

export default function Room({ roomId, role, initialPeers, onLeave }) {
    // The health worker points the phone at the patient, so start with the rear camera
  const [facing, setFacing] = useState(role === "health-worker" ? "environment" : "user");
  const { stream, error, canSwitch } = useLocalMedia(facing);
  const { remoteStream, connectionState, getPc, iceInfo } = useWebRTC({
    localStream: stream,
    role,
  });
  const connected = connectionState === "connected";

  const localRef = useRef(null);
  const remoteRef = useRef(null);
  const remoteCanvasRef = useRef(null);

  const [peers, setPeers] = useState(initialPeers);
  const [peersSeen, setPeersSeen] = useState(initialPeers);
  if (initialPeers !== peersSeen) {
    // the server sent a fresh list after we reconnected
    setPeersSeen(initialPeers);
    setPeers(initialPeers);
  }
  const [soundOn, setSoundOn] = useState(false);
  const [capKbps, setCapKbps] = useState(null);
  const [roiPolicy, setRoiPolicy] = useState("auto");
  const [profileId, setProfileId] = useState("manual");
  const [profileRunning, setProfileRunning] = useState(false);
  const [remoteSize, setRemoteSize] = useState(null); // { w, h, mosaic } of the picture shown

  // myRois:        the regions I marked on the video I receive: [{ id, x, y, w, h }]
  // liveRois:      where the other side's tracker says each of them is now: { [id]: { roi, status } }
  // requestedRois: the regions the other side marked on MY camera (tracking starts here)
  // trackedRois:   where my tracker says each of them is now: { [id]: { roi, status } }
  const [myRois, setMyRois] = useState([]);
  const [liveRois, setLiveRois] = useState({});
  const [requestedRois, setRequestedRois] = useState([]);
  const [trackedRois, setTrackedRois] = useState({});
  const [limitHit, setLimitHit] = useState(false);
  const myRoisRef = useRef([]);
  const limitTimer = useRef(null);

  function handleTracked(update) {
    setTrackedRois(update);
    socket.emit("rois-live", {
      rois: Object.entries(update).map(([id, v]) => ({ id, roi: v.roi, status: v.status })),
    });
  }

  useRegionTracker({
    videoRef: localRef,
    anchors: requestedRois,
    onUpdate: handleTracked,
  });

  // The regions my camera should treat as important. A region whose tracking is lost is left
  // out; if every region is lost, the normal full picture is sent so a wound is never left blurred.
  const activeRegions = requestedRois.flatMap((r) => {
    const t = trackedRois[r.id];
    if (t?.status === "lost") return [];
    return [t ? t.roi : { x: r.x, y: r.y, w: r.w, h: r.h }];
  });
  const hasRegion = activeRegions.length > 0;

  const stats = useStats(getPc, connected);
  const adaptive = useAdaptiveController({
    getPc,
    stats,
    capKbps,
    active: connected,
    mosaicWanted: connected && hasRegion,
    roiPolicy,
  });

    const log = useSessionLog({
    stats,
    adaptive,
    capKbps,
    regionCount: activeRegions.length,
    roiPolicy,
  });
  const profileElapsed = useNetworkProfile({
    profileId,
    running: profileRunning,
    onCap: setCapKbps,
  });
  const timeline = useTimeline({
    active: connected,
    levelId: adaptive.levelId,
    mosaicOn: adaptive.mosaicOn,
    capKbps,
  });

  useRoiSender({
    videoRef: localRef,
    localStream: stream,
    getPc,
    enabled: adaptive.mosaicOn,
    regions: activeRegions,
    fps: adaptive.picture.fps,
  });

  useRemoteRender({
    videoRef: remoteRef,
    canvasRef: remoteCanvasRef,
    onInfo: setRemoteSize,
  });

  // Detect incoming video that has stopped (so a frozen frame is never mistaken for live)
  const [stalled, setStalled] = useState(false);
  const lowCount = useRef(0);

  useEffect(() => {
    if (!connected || stats.inVideoKbps === null) {
      lowCount.current = 0;
      setStalled(false);
      return;
    }
    lowCount.current = stats.inVideoKbps < 8 ? lowCount.current + 1 : 0;
    setStalled(lowCount.current >= 3);
  }, [stats, connected]);

  useEffect(() => {
    if (localRef.current) localRef.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    if (remoteRef.current) remoteRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  useEffect(() => {
    const onPeerJoined = ({ role: peerRole }) =>
      setPeers((prev) => (prev.includes(peerRole) ? prev : [...prev, peerRole]));
    const onPeerLeft = ({ role: peerRole }) =>
      setPeers((prev) => prev.filter((r) => r !== peerRole));

    socket.on("peer-joined", onPeerJoined);
    socket.on("peer-left", onPeerLeft);
    return () => {
      socket.off("peer-joined", onPeerJoined);
      socket.off("peer-left", onPeerLeft);
    };
  }, []);

  useEffect(() => {
    // The other side marked, moved or cleared regions on my camera
    const onRois = ({ rois }) => {
      setRequestedRois(rois);
      setTrackedRois((prev) => {
        const keep = {};
        for (const r of rois) if (prev[r.id]) keep[r.id] = prev[r.id];
        return keep;
      });
    };
    // The other side's tracker reports where my marked regions are now
    const onRoisLive = ({ rois }) => {
      if (myRoisRef.current.length === 0) return;
      setLiveRois(Object.fromEntries(rois.map((r) => [r.id, r])));
    };
    // When the other side (re)joins, tell it about the regions I already marked
    const onPeerReady = () => {
      if (myRoisRef.current.length > 0) socket.emit("rois", { rois: myRoisRef.current });
    };
    const onPeerLeft = () => {
      setRequestedRois([]);
      setTrackedRois({});
      setLiveRois({});
    };

    socket.on("rois", onRois);
    socket.on("rois-live", onRoisLive);
    socket.on("peer-ready", onPeerReady);
    socket.on("peer-left", onPeerLeft);
    return () => {
      socket.off("rois", onRois);
      socket.off("rois-live", onRoisLive);
      socket.off("peer-ready", onPeerReady);
      socket.off("peer-left", onPeerLeft);
    };
  }, []);

  function commitRois(next) {
    myRoisRef.current = next;
    setMyRois(next);
    socket.emit("rois", { rois: next });
  }

  const forgetLive = (id) =>
    setLiveRois((prev) => {
      const rest = { ...prev };
      delete rest[id];
      return rest;
    });

  function handleAddRoi(box) {
    const cur = myRoisRef.current;
        if (cur.length >= MAX_REGIONS) {
      handleLimit();
      return;
    }
    const id = newRegionId(cur.map((r) => r.id));
    commitRois([...cur, { id, ...box }]);
  }

  function handleUpdateRoi(id, box) {
    commitRois(myRoisRef.current.map((r) => (r.id === id ? { ...r, ...box } : r)));
    forgetLive(id);
  }

  function handleRemoveRoi(id) {
    commitRois(myRoisRef.current.filter((r) => r.id !== id));
    forgetLive(id);
  }

  function handleClearRois() {
    commitRois([]);
    setLiveRois({});
  }

  function handleLimit() {
    setLimitHit(true);
    clearTimeout(limitTimer.current);
    limitTimer.current = setTimeout(() => setLimitHit(false), 3500);
  }

  useEffect(() => () => clearTimeout(limitTimer.current), []);

  function handleLeave() {
    socket.emit("leave-room");
    onLeave();
  }

  const otherRole = role === "doctor" ? "health-worker" : "doctor";
  const peerPresent = peers.includes(otherRole);

  let badgeText;
  let badgeClass;
  if (!peerPresent) {
    badgeText = `Waiting for the ${ROLE_LABEL[otherRole]}...`;
    badgeClass = "wait";
  } else if (connected) {
    badgeText = `${ROLE_LABEL[otherRole]} connected`;
    badgeClass = "ok";
  } else {
    badgeText = CONNECTION_LABEL[connectionState] || connectionState;
    badgeClass = "wait";
  }

  // What each overlay draws: marked position, replaced by the tracker's position when known
  const shownRois = myRois.map((r) => {
    const live = liveRois[r.id];
    return live ? { id: r.id, ...live.roi, status: live.status } : r;
  });
  const cameraRois = requestedRois.map((r) => {
    const t = trackedRois[r.id];
    return t ? { id: r.id, ...t.roi, status: t.status } : r;
  });

  const lostCount = shownRois.filter((r) => r.status === "lost").length;
  const fixedCount = shownRois.filter((r) => r.status === "fixed").length;

  let hint = "";
  if (limitHit) {
    hint = `You can mark up to ${MAX_REGIONS} regions. Remove one first (use the buttons below the video).`;
  } else if (lostCount > 0) {
    hint =
      lostCount === myRois.length && myRois.length === 1
        ? "Tracking lost. Drag the box onto the region, or click or drag elsewhere to re-mark it."
        : "Tracking lost for a region (dashed box). Drag that box back onto the area to re-mark it.";
  } else if (fixedCount > 0) {
    hint =
      "A region has too little detail to follow, so its box stays where you marked it. Include an edge or a mark in the box so it can track.";
  } else if (requestedRois.length > 0) {
    hint = `The ${ROLE_LABEL[otherRole]} marked ${requestedRois.length} priority ${
      requestedRois.length === 1 ? "region" : "regions"
    } on your camera. They follow as you move.`;
  } else if (myRois.length > 0) {
    hint = `${myRois.length} of ${MAX_REGIONS} priority regions sent. Click or drag on empty space to add another, drag a box to move it, or a corner to resize it.`;
  } else if (remoteStream) {
    hint = `Tip: click or drag on the video to mark a region you need to see clearly, such as a wound. You can mark up to ${MAX_REGIONS} regions.`;
  }

  return (
    <div>
      <div className="room-bar">
        <div className="room-meta">
          Room <strong>{roomId}</strong> · You are the {ROLE_LABEL[role]}
        </div>
        <div>
          <span className={`badge ${badgeClass}`}>{badgeText}</span>{" "}
          <button className="btn" onClick={handleLeave}>
            Leave
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="video-stage">
        <div className="video-wrap">
          <video
            ref={remoteRef}
            className="remote-video"
            autoPlay
            playsInline
            muted={!soundOn}
          />
          <canvas ref={remoteCanvasRef} className="remote-canvas" />
          {!remoteStream && (
            <div className="video-placeholder">
              {peerPresent
                ? "Waiting for video..."
                : `Waiting for the ${ROLE_LABEL[otherRole]}...`}
            </div>
          )}
          {remoteStream && stalled && (
            <div className="video-paused">
              Video paused. The other side has a weak connection. Audio is still live.
            </div>
          )}
          {remoteSize?.mosaic && (
            <span className="video-mode">Region priority mode</span>
          )}
          <RoiOverlay
            videoRef={remoteRef}
            source={remoteSize ?? undefined}
            rois={shownRois}
            onAdd={remoteStream ? handleAddRoi : undefined}
            onUpdate={remoteStream ? handleUpdateRoi : undefined}
            onLimit={handleLimit}
            showLabels
          />
          <span className="video-label">{ROLE_LABEL[otherRole]}</span>
        </div>

        <div className="video-pip">
          <video
            ref={localRef}
            className={facing === "user" ? "mirror" : undefined}
            autoPlay
            playsInline
            muted
          />
          <RoiOverlay videoRef={localRef} rois={cameraRois} mirrored={facing === "user"} />
          <span className="video-label">You</span>
        </div>
      </div>

      <div className="controls">

        <button className="btn" onClick={() => setSoundOn((v) => !v)}>
          {soundOn ? "Mute sound" : "Turn sound on"}
        </button>
                {canSwitch && (
          <button
            className="btn"
            onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
          >
            Switch camera
          </button>
        )}
        <button className="btn" onClick={handleClearRois} disabled={myRois.length === 0}>
          Clear all regions
        </button>
      </div>

      {myRois.length > 0 && (
        <div className="region-chips">
          {myRois.map((r, i) => (
            <span className="chip" key={r.id}>
              <span className="chip-dot" />
              Priority {i + 1}
              <button
                type="button"
                className="chip-x"
                aria-label={`Remove priority region ${i + 1}`}
                onClick={() => handleRemoveRoi(r.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      {hint && <p className="hint">{hint}</p> }
      
      <Chat role={role} />

      <AdaptivePanel
        capKbps={capKbps}
        onCapChange={setCapKbps}
        adaptive={adaptive}
        roiPolicy={roiPolicy}
        onPolicyChange={setRoiPolicy}
        regionCount={activeRegions.length}
        profileId={profileId}
        onProfileChange={setProfileId}
        profileRunning={profileRunning}
        onProfileRunningChange={setProfileRunning}
        profileElapsed={profileElapsed}
        timeline={timeline}
      />
      <StatsPanel stats={stats} iceInfo={iceInfo} />
            <RecordingPanel log={log} />
    </div>
  );
}