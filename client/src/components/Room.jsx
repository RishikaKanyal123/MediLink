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
  const { stream, error } = useLocalMedia();
  const { remoteStream, connectionState, getPc } = useWebRTC({
    localStream: stream,
    role,
  });
  const connected = connectionState === "connected";

  const localRef = useRef(null);
  const remoteRef = useRef(null);
  const remoteCanvasRef = useRef(null);

  const [peers, setPeers] = useState(initialPeers);
  const [soundOn, setSoundOn] = useState(false);
  const [capKbps, setCapKbps] = useState(null);
  const [roiPolicy, setRoiPolicy] = useState("auto");
    const [profileId, setProfileId] = useState("manual");
  const [profileRunning, setProfileRunning] = useState(false);
  const [remoteSize, setRemoteSize] = useState(null); // { w, h, mosaic } of the picture shown

  // myRoi:        the region I marked on the video I receive
  // liveRoi:      where the other side's tracker says that region is now
  // requestedRoi: the region the other side marked on MY camera (tracking starts here)
  // trackedRoi:   where my tracker says that region is now
  const [myRoi, setMyRoi] = useState(null);
  const [liveRoi, setLiveRoi] = useState(null);
  const [requestedRoi, setRequestedRoi] = useState(null);
  const [trackedRoi, setTrackedRoi] = useState(null);
  const myRoiRef = useRef(null);

  function handleTracked(update) {
    setTrackedRoi(update);
    socket.emit("roi-live", update);
  }

  useRegionTracker({
    videoRef: localRef,
    anchor: requestedRoi,
    onUpdate: handleTracked,
  });

  // The region my camera should treat as important. If tracking is lost, none:
  // the normal full picture is sent so the wound is never left blurred.
  let activeRegion = trackedRoi?.roi ?? requestedRoi;
  if (trackedRoi?.status === "lost") activeRegion = null;
  const hasRegion = activeRegion !== null && activeRegion !== undefined;

  const stats = useStats(getPc, connected);
  const adaptive = useAdaptiveController({
    getPc,
    stats,
    capKbps,
    active: connected,
        mosaicWanted: connected && hasRegion,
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
    region: activeRegion,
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
    myRoiRef.current = myRoi;
  }, [myRoi]);

  useEffect(() => {
    // The other side marked (or cleared) a region on my camera
    const onRoi = ({ roi }) => {
      setRequestedRoi(roi ?? null);
      setTrackedRoi(null);
    };
    // The other side's tracker reports where my marked region is now
    const onRoiLive = ({ roi, status }) => {
      if (myRoiRef.current) setLiveRoi({ roi, status });
    };
    // When the other side (re)joins, tell it about the region I already marked
    const onPeerReady = () => {
      if (myRoiRef.current) socket.emit("roi", { roi: myRoiRef.current });
    };
    const onPeerLeft = () => {
      setRequestedRoi(null);
      setTrackedRoi(null);
      setLiveRoi(null);
    };

    socket.on("roi", onRoi);
    socket.on("roi-live", onRoiLive);
    socket.on("peer-ready", onPeerReady);
    socket.on("peer-left", onPeerLeft);
    return () => {
      socket.off("roi", onRoi);
      socket.off("roi-live", onRoiLive);
      socket.off("peer-ready", onPeerReady);
      socket.off("peer-left", onPeerLeft);
    };
  }, []);

  function handleRoiChange(roi) {
    setMyRoi(roi);
    setLiveRoi(null);
    socket.emit("roi", { roi });
  }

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

  let regionLabel = "Priority";
  if (liveRoi?.status === "lost") regionLabel = "Searching...";
  else if (liveRoi?.status === "fixed") regionLabel = "Priority (fixed)";

  let hint = "";
  if (liveRoi?.status === "lost") {
    hint = "Tracking lost. Drag the box onto the region, or click or drag elsewhere to re-mark it.";
  } else if (liveRoi?.status === "fixed") {
    hint =
      "This area has too little detail to follow, so the box stays where you marked it. Include an edge or a mark in the box so it can track.";
  } else if (requestedRoi) {
    hint = `The ${ROLE_LABEL[otherRole]} marked a priority region on your camera. It follows the region as you move.`;
  } else if (myRoi) {
    hint = "Priority region sent. Drag the box to move it, drag a corner to resize it, or press Clear region.";
  } else if (remoteStream) {
    hint = "Tip: click or drag on the video to mark the region you need to see clearly, such as the wound. Then drag the box to move it, or a corner to resize it.";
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
            roi={liveRoi?.roi ?? myRoi}
            status={liveRoi?.status}
            onChange={remoteStream ? handleRoiChange : undefined}
            label={regionLabel}
          />
          <span className="video-label">{ROLE_LABEL[otherRole]}</span>
        </div>

        <div className="video-pip">
          <video ref={localRef} autoPlay playsInline muted />
          <RoiOverlay
            videoRef={localRef}
            roi={trackedRoi?.roi ?? requestedRoi}
            status={trackedRoi?.status}
            mirrored
          />
          <span className="video-label">You</span>
        </div>
      </div>

      <div className="controls">
        <button className="btn" onClick={() => setSoundOn((v) => !v)}>
          {soundOn ? "Mute sound" : "Turn sound on"}
        </button>
        <button
          className="btn"
          onClick={() => handleRoiChange(null)}
          disabled={!myRoi}
        >
          Clear region
        </button>
      </div>

      {hint && <p className="hint">{hint}</p>}

      <AdaptivePanel
        capKbps={capKbps}
        onCapChange={setCapKbps}
        adaptive={adaptive}
        roiPolicy={roiPolicy}
        onPolicyChange={setRoiPolicy}
        hasRegion={hasRegion}
        profileId={profileId}
        onProfileChange={setProfileId}
        profileRunning={profileRunning}
        onProfileRunningChange={setProfileRunning}
        profileElapsed={profileElapsed}
        timeline={timeline}
      />
      <StatsPanel stats={stats} />
    </div>
  );
}