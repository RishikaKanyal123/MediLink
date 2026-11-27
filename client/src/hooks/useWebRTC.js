import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "../socket";

const ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];

const toPlain = (d) => ({ type: d.type, sdp: d.sdp });

export default function useWebRTC({ localStream, role }) {
  const [remoteStream, setRemoteStream] = useState(null);
  const [connectionState, setConnectionState] = useState("new");

  const localStreamRef = useRef(null);
  const syncRef = useRef(() => {});
  const pcRef = useRef(null);
  const getPc = useCallback(() => pcRef.current, []);

  // Keep the latest camera stream and re-sync when it becomes available
  useEffect(() => {
    localStreamRef.current = localStream;
    syncRef.current();
  }, [localStream]);

  useEffect(() => {
    const polite = role === "doctor";
    let pc = null;
    let peerReady = false;
    let makingOffer = false;
    let ignoreOffer = false;
    let queue = Promise.resolve();

    function ensurePc() {
      if (pc) return pc;
      const conn = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pc = conn;
      pcRef.current = conn;

      conn.onnegotiationneeded = async () => {
        try {
          makingOffer = true;
          await conn.setLocalDescription();
          socket.emit("signal", {
            description: toPlain(conn.localDescription),
          });
        } catch (err) {
          console.error("negotiation error:", err);
        } finally {
          makingOffer = false;
        }
      };

      conn.onicecandidate = ({ candidate }) => {
        if (candidate) socket.emit("signal", { candidate: candidate.toJSON() });
      };

      conn.ontrack = ({ streams }) => {
        if (streams[0]) setRemoteStream(streams[0]);
      };

      conn.onconnectionstatechange = () => {
        setConnectionState(conn.connectionState);
        if (conn.connectionState === "failed") conn.restartIce();
      };

      return conn;
    }

    function addLocalTracks() {
      const stream = localStreamRef.current;
      if (!pc || !stream) return;
      const senders = pc.getSenders();
           stream.getTracks().forEach((track) => {
        // Never add a second sender of the same kind: the video sender may be
        // carrying the region mosaic instead of the camera track
        const covered = senders.some(
          (s) => s.track && (s.track === track || s.track.kind === track.kind)
        );
        if (!covered) pc.addTrack(track, stream);
      });
    }

    // The Health Worker opens the connection once the Doctor is ready.
    // The Doctor only adds its tracks to a connection that already exists.
    function sync() {
      if (!peerReady) return;
      if (role === "health-worker") {
        if (localStreamRef.current) {
          ensurePc();
          addLocalTracks();
        }
      } else if (pc) {
        addLocalTracks();
      }
    }
    syncRef.current = sync;

    function closePc() {
      if (pc) {
        pc.onnegotiationneeded = null;
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
        pc = null;
      }
      pcRef.current = null;
      makingOffer = false;
      ignoreOffer = false;
      setRemoteStream(null);
      setConnectionState("new");
    }

    async function handleSignal({ description, candidate }) {
      try {
        const conn = ensurePc();
        addLocalTracks();

        if (description) {
          const offerCollision =
            description.type === "offer" &&
            (makingOffer || conn.signalingState !== "stable");
          ignoreOffer = !polite && offerCollision;
          if (ignoreOffer) return;

          await conn.setRemoteDescription(description);
          if (description.type === "offer") {
            await conn.setLocalDescription();
            socket.emit("signal", {
              description: toPlain(conn.localDescription),
            });
          }
        } else if (candidate) {
          try {
            await conn.addIceCandidate(candidate);
          } catch (err) {
            if (!ignoreOffer) throw err;
          }
        }
      } catch (err) {
        console.error("signalling error:", err);
      }
    }

    const onSignal = (msg) => {
      // process messages one at a time, in order
      queue = queue.then(() => handleSignal(msg));
    };

    const onPeerReady = ({ reply } = {}) => {
      peerReady = true;
      if (!reply) socket.emit("ready", { reply: true });
      sync();
    };

    const onPeerLeft = () => {
      peerReady = false;
      closePc();
    };

    socket.on("signal", onSignal);
    socket.on("peer-ready", onPeerReady);
    socket.on("peer-left", onPeerLeft);

    // Tell the other side that we are listening
    socket.emit("ready", { reply: false });

    return () => {
      socket.off("signal", onSignal);
      socket.off("peer-ready", onPeerReady);
      socket.off("peer-left", onPeerLeft);
      syncRef.current = () => {};
      closePc();
    };
  }, [role]);

  return { remoteStream, connectionState, getPc };
}