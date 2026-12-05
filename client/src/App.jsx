import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { socket } from "./socket";
import { getClientId } from "./lib/clientId";
import Lobby from "./components/Lobby";
import Room from "./components/Room";

const REJOIN_TRIES = 6;

// Subscribing this way never misses a "connect" that happens before the page has mounted
const subscribeToSocket = (callback) => {
  socket.on("connect", callback);
  socket.on("disconnect", callback);
  return () => {
    socket.off("connect", callback);
    socket.off("disconnect", callback);
  };
};
const isSocketConnected = () => socket.connected;

export default function App() {
  const connected = useSyncExternalStore(subscribeToSocket, isSocketConnected);
  const [session, setSession] = useState(null); // { roomId, role, peers }
  const [notice, setNotice] = useState("");
  const sessionRef = useRef(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    let retryTimer = null;

    // The server forgets who we are when the connection drops, so after reconnecting we
    // ask for our old seat back. The call itself keeps running in the meantime.
    function rejoin(attempt = 1) {
      const s = sessionRef.current;
      if (!s) return;

      socket
        .timeout(5000)
        .emit(
          "join-room",
          { roomId: s.roomId, role: s.role, clientId: getClientId() },
          (err, res) => {
            if (!sessionRef.current) return; // they left in the meantime
            if (!err && res?.ok) {
              setSession((cur) => (cur ? { ...cur, peers: res.peers } : cur));
              socket.emit("ready", { reply: false }); // so the other side re-sends its state
              return;
            }
            if (attempt < REJOIN_TRIES) {
              retryTimer = setTimeout(() => rejoin(attempt + 1), 1500 * attempt);
            } else {
              setSession(null);
              setNotice(res?.error || "The connection was lost. Please join the room again.");
            }
          }
        );
    }

    const onConnect = () => {
      if (sessionRef.current) rejoin();
    };

    socket.on("connect", onConnect);
    return () => {
      clearTimeout(retryTimer);
      socket.off("connect", onConnect);
    };
  }, []);

  let statusText = "Server offline";
  if (connected) statusText = "Server connected";
  else if (session) statusText = "Reconnecting...";

  return (
    <div className="app">
      <header className="header">
        <h1>MediLink</h1>
        <div className="status">
          <span className={`dot ${connected ? "on" : ""}`} />
          {statusText}
        </div>
      </header>

      {session ? (
        <Room
          key={session.roomId}
          roomId={session.roomId}
          role={session.role}
          initialPeers={session.peers}
          onLeave={() => setSession(null)}
        />
      ) : (
        <Lobby
          connected={connected}
          notice={notice}
          onJoined={(s) => {
            setNotice("");
            setSession(s);
          }}
        />
      )}
    </div>
  );
}