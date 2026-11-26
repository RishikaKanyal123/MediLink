import { useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import useLocalMedia from "../hooks/useLocalMedia";

const ROLE_LABEL = {
  "health-worker": "Health Worker",
  doctor: "Doctor",
};

export default function Room({ roomId, role, initialPeers, onLeave }) {
  const { stream, error } = useLocalMedia();
  const videoRef = useRef(null);
  const [peers, setPeers] = useState(initialPeers);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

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

  function handleLeave() {
    socket.emit("leave-room");
    onLeave();
  }

  const otherRole = role === "doctor" ? "health-worker" : "doctor";
  const peerPresent = peers.includes(otherRole);

  return (
    <div>
      <div className="room-bar">
        <div className="room-meta">
          Room <strong>{roomId}</strong> · You are the {ROLE_LABEL[role]}
        </div>
        <div>
          <span className={`badge ${peerPresent ? "ok" : "wait"}`}>
            {peerPresent
              ? `${ROLE_LABEL[otherRole]} connected`
              : `Waiting for the ${ROLE_LABEL[otherRole]}...`}
          </span>{" "}
          <button className="btn" onClick={handleLeave}>
            Leave
          </button>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="video-wrap">
        <video ref={videoRef} autoPlay playsInline muted />
        <span className="video-label">You ({ROLE_LABEL[role]})</span>
      </div>
    </div>
  );
}
