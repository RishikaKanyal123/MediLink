import { useEffect, useState } from "react";
import { socket } from "./socket";
import Lobby from "./components/Lobby";
import Room from "./components/Room";

export default function App() {
  const [connected, setConnected] = useState(socket.connected);
  const [session, setSession] = useState(null); // { roomId, role, peers }

  useEffect(() => {
    const onConnect = () => setConnected(true);
    const onDisconnect = () => {
      setConnected(false);
      setSession(null); // the server forgets us when the connection drops
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
    };
  }, []);

  return (
    <div className="app">
      <header className="header">
        <h1>MediLink</h1>
        <div className="status">
          <span className={`dot ${connected ? "on" : ""}`} />
          {connected ? "Server connected" : "Server offline"}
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
        <Lobby connected={connected} onJoined={setSession} />
      )}
    </div>
  );
}