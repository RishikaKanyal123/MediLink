import { useCallback, useEffect, useRef, useState } from "react";
import { socket } from "../socket";
import { loadIceServers } from "../lib/ice";

const toPlain = (d) => ({ type: d.type, sdp: d.sdp });

// Open the page with ?relay at the end of the address to force every call through the TURN
// server. It is the quickest way to prove that TURN works.
const FORCE_RELAY = new URLSearchParams(window.location.search).has("relay");

// How long a "disconnected" call may stay that way before we try to find a new network path
const RESTART_AFTER_MS = 3000;

export default function useWebRTC({ localStream, role }) {
  const [remoteStream, setRemoteStream] = useState(null);
  const [connectionState, setConnectionState] = useState("new");
  const [iceInfo, setIceInfo] = useState(null); // { hasTurn, source }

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
    let iceServers = null;
    let disposed = false;
    let peerReady = false;
    let makingOffer = false;
    let ignoreOffer = false;
    let restartTimer = null;
    let queue = Promise.resolve();

    // Load the STUN/TURN list first: a connection must be created with the full list
    const icePromise = loadIceServers().then((info) => {
      if (disposed) return;
      iceServers = info.servers;
      setIceInfo({ hasTurn: info.hasTurn, source: info.source });
      sync();
    });

    function ensurePc() {
      if (pc) return pc;
      const conn = new RTCPeerConnection({
        iceServers,
        iceTransportPolicy: FORCE_RELAY ? "relay" : "all",
      });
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
        clearTimeout(restartTimer);

        if (conn.connectionState === "failed") {
          conn.restartIce();
        } else if (conn.connectionState === "disconnected") {
          // Often a short glitch that heals by itself. If it does not (for example after
          // switching from Wi-Fi to mobile data), look for a new path.
          restartTimer = setTimeout(() => {
            if (pc === conn && conn.connectionState === "disconnected") conn.restartIce();
          }, RESTART_AFTER_MS);
        }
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
        const sender = senders.find((s) => s.track && s.track.kind === track.kind);
        if (!sender) {
          pc.addTrack(track, stream);
        } else if (sender.track !== track && sender.track.readyState === "ended") {
          // The camera was switched: the old track has ended, so continue with the new one
          sender.replaceTrack(track).catch((err) => console.error("replaceTrack failed:", err));
        }
      });
    }

    // The Health Worker opens the connection once the Doctor is ready.
    // The Doctor only adds its tracks to a connection that already exists.
    function sync() {
      if (disposed || !peerReady || !iceServers) return;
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
      clearTimeout(restartTimer);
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
      if (disposed) return;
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
      // process messages one at a time, in order (and only once the ICE list is loaded)
      queue = queue.then(() => icePromise).then(() => handleSignal(msg));
    };

    const onPeerReady = ({ reply } = {}) => {
      peerReady = true;
      if (!reply) socket.emit("ready", { reply: true });
      sync();
      // The other side re-announced itself, for example after a signalling reconnect.
      // If the media path died in the meantime, find a new one.
      if (pc && (pc.connectionState === "disconnected" || pc.connectionState === "failed")) {
        pc.restartIce();
      }
    };

    const onPeerLeft = () => {
      peerReady = false;
      closePc();
    };

    // The device got its network back
    const onOnline = () => {
      if (pc && (pc.connectionState === "disconnected" || pc.connectionState === "failed")) {
        pc.restartIce();
      }
    };

    socket.on("signal", onSignal);
    socket.on("peer-ready", onPeerReady);
    socket.on("peer-left", onPeerLeft);
    window.addEventListener("online", onOnline);

    // Tell the other side that we are listening
    socket.emit("ready", { reply: false });

    return () => {
      disposed = true;
      socket.off("signal", onSignal);
      socket.off("peer-ready", onPeerReady);
      socket.off("peer-left", onPeerLeft);
      window.removeEventListener("online", onOnline);
      syncRef.current = () => {};
      closePc();
    };
  }, [role]);

  return { remoteStream, connectionState, getPc, iceInfo };
}