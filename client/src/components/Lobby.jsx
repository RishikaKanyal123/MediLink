import { useState } from "react";
import { socket } from "../socket";
import { getClientId } from "../lib/clientId";

const ROLES = [
  { value: "health-worker", label: "Health Worker" },
  { value: "doctor", label: "Doctor" },
];

export default function Lobby({ connected, notice, onJoined }) {
  const [roomId, setRoomId] = useState("");
  const [role, setRole] = useState("health-worker");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function generateCode() {
    setRoomId(Math.random().toString(36).slice(2, 8));
  }

  function handleJoin(e) {
    e.preventDefault();
    setError("");
    setBusy(true);

    socket.timeout(5000).emit("join-room", { roomId, role }, (err, res) => {
      setBusy(false);
      if (err) {
        setError("The server did not respond. Please try again.");
        return;
      }
      if (!res.ok) {
        setError(res.error || "Could not join the room.");
        return;
      }
      onJoined({ roomId: res.roomId, role, peers: res.peers });
    });
  }

  return (
    <form className="card" onSubmit={handleJoin}>
      <h2>Join a consultation</h2>

      <div className="field">
        <label htmlFor="room">Room code</label>
        <div className="row">
          <input
            id="room"
            type="text"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            placeholder="e.g. abc123"
            autoComplete="off"
          />
          <button type="button" className="btn" onClick={generateCode}>
            Generate
          </button>
        </div>
      </div>

      <div className="field">
        <label>I am the</label>
        <div className="roles">
          {ROLES.map((r) => (
            <button
              key={r.value}
              type="button"
              className={`role-btn ${role === r.value ? "active" : ""}`}
              onClick={() => setRole(r.value)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {(error || notice) && <p className="error">{error || notice}</p>}

      <button
        type="submit"
        className="btn btn-primary"
        disabled={!connected || busy || !roomId.trim()}
      >
        {busy ? "Joining..." : "Join room"}
      </button>
    </form>
  );
}