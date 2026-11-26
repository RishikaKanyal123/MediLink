import { useEffect, useState } from "react";
import { io } from "socket.io-client";

const SERVER_URL = "http://localhost:5000";

export default function App() {
  const [status, setStatus] = useState("connecting...");

  useEffect(() => {
    const socket = io(SERVER_URL);
    socket.on("connect", () => setStatus(`connected (${socket.id})`));
    socket.on("disconnect", () => setStatus("disconnected"));
    socket.on("connect_error", () => setStatus("server not reachable"));
    return () => socket.disconnect();
  }, []);

  return (
    <div style={{ padding: 24, fontFamily: "sans-serif" }}>
      <h1>MediLink</h1>
      <p>Signalling server: {status}</p>
    </div>
  );
}