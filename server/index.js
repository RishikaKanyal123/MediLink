import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";

const app = express();
app.use(cors());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const ROLES = ["health-worker", "doctor"];

// roomId -> Map(socketId -> role)
const rooms = new Map();

function validRoi(r) {
  if (r === null) return true;
  if (!r || typeof r !== "object") return false;
  const { x, y, w, h } = r;
  return (
    [x, y, w, h].every((n) => typeof n === "number" && Number.isFinite(n)) &&
    x >= 0 &&
    y >= 0 &&
    w > 0 &&
    h > 0 &&
    x + w <= 1.001 &&
    y + h <= 1.001
  );
}

function removeFromRoom(socket) {
  const { roomId, role } = socket.data;
  if (!roomId) return;

  const members = rooms.get(roomId);
  if (members) {
    members.delete(socket.id);
    if (members.size === 0) rooms.delete(roomId);
  }

  socket.to(roomId).emit("peer-left", { role });
  socket.leave(roomId);
  socket.data.roomId = null;
  socket.data.role = null;
  console.log(`${socket.id} left room "${roomId}" (${role})`);
}

io.on("connection", (socket) => {
  console.log("client connected:", socket.id);

  socket.on("join-room", ({ roomId, role } = {}, ack) => {
    const reply = typeof ack === "function" ? ack : () => {};

    if (typeof roomId !== "string" || !roomId.trim()) {
      return reply({ ok: false, error: "Room code is required." });
    }
    if (!ROLES.includes(role)) {
      return reply({ ok: false, error: "Invalid role." });
    }
    if (socket.data.roomId) {
      return reply({ ok: false, error: "You are already in a room." });
    }

    const id = roomId.trim().toLowerCase();
    const members = rooms.get(id) ?? new Map();

    if (members.size >= 2) {
      return reply({ ok: false, error: "This room is full." });
    }
    if ([...members.values()].includes(role)) {
      return reply({
        ok: false,
        error: `The ${role.replace("-", " ")} seat is already taken in this room.`,
      });
    }

    members.set(socket.id, role);
    rooms.set(id, members);
    socket.join(id);
    socket.data.roomId = id;
    socket.data.role = role;

    const peers = [...members.entries()]
      .filter(([sid]) => sid !== socket.id)
      .map(([, r]) => r);

    socket.to(id).emit("peer-joined", { role });
    console.log(`${socket.id} joined room "${id}" as ${role}`);
    reply({ ok: true, roomId: id, peers });
  });

    // --- WebRTC signalling relay ---
  const relay = (event, payload) => {
    const { roomId } = socket.data;
    if (!roomId) return;
    socket.to(roomId).emit(event, payload);
  };
  socket.on("signal", (payload) => relay("signal", payload));
  socket.on("ready", (payload) => relay("peer-ready", payload));
  socket.on("roi", (payload) => {
    if (!payload || !validRoi(payload.roi)) return;
    relay("roi", { roi: payload.roi });
  });

    socket.on("roi-live", (payload) => {
    if (!payload || payload.roi === null || !validRoi(payload.roi)) return;
    if (!["tracking", "fixed", "lost"].includes(payload.status)) return;
    relay("roi-live", { roi: payload.roi, status: payload.status });
  });
  socket.on("leave-room", () => removeFromRoom(socket));

  socket.on("disconnecting", () => removeFromRoom(socket));

  socket.on("disconnect", () => {
    console.log("client disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));