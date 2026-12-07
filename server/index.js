import "dotenv/config";
import express from "express";
import http from "http";
import cors from "cors";
import { Server } from "socket.io";

const MAX_REGIONS = 4; // keep equal to MAX_REGIONS in client/src/lib/mosaic.js
const REJOIN_GRACE_MS = Number(process.env.REJOIN_GRACE_MS) || 20000;

// In production set CLIENT_ORIGIN to your website address (comma separated for several).
const ORIGIN = process.env.CLIENT_ORIGIN
  ? process.env.CLIENT_ORIGIN.split(",").map((s) => s.trim())
  : "*";

const app = express();
app.use(cors({ origin: ORIGIN }));

// ---------------------------------------------------------------------------
// ICE servers (STUN + TURN) handed to the browsers.
// STUN alone cannot connect two phones on strict mobile or office networks;
// a TURN server relays the call when a direct path is impossible.
// Configure TURN with environment variables (see server/.env.example).
// ---------------------------------------------------------------------------
const STUN = [
  { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
];
const ICE_TTL_MS = 10 * 60 * 1000;
let iceCache = { at: 0, servers: null };

async function buildIceServers() {
  const servers = [...STUN];
  let complete = true;

  // 1. Any list you like, as JSON
  if (process.env.ICE_SERVERS_JSON) {
    try {
      const extra = JSON.parse(process.env.ICE_SERVERS_JSON);
      if (Array.isArray(extra)) servers.push(...extra);
    } catch (err) {
      console.error("ICE_SERVERS_JSON is not valid JSON:", err.message);
    }
  }

  // 2. One TURN server with a fixed username and password (for example your own coturn)
  const { TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  if (TURN_URLS && TURN_USERNAME && TURN_CREDENTIAL) {
    servers.push({
      urls: TURN_URLS.split(",").map((s) => s.trim()).filter(Boolean),
      username: TURN_USERNAME,
      credential: TURN_CREDENTIAL,
    });
  }

  // 3. Metered.ca (free plan): fetch the current server list with the credential API key
  const { METERED_DOMAIN, METERED_API_KEY } = process.env;
  if (METERED_DOMAIN && METERED_API_KEY) {
    try {
      const url = `https://${METERED_DOMAIN}/api/v1/turn/credentials?apiKey=${encodeURIComponent(
        METERED_API_KEY
      )}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      if (Array.isArray(list)) servers.push(...list);
    } catch (err) {
      complete = false;
      console.error("Could not fetch TURN credentials from Metered:", err.message);
    }
  }

  return { servers, complete };
}

async function getIceServers() {
  const fresh = iceCache.servers && Date.now() - iceCache.at < ICE_TTL_MS;
  if (fresh) return iceCache.servers;

  const { servers, complete } = await buildIceServers();
  if (complete) {
    iceCache = { at: Date.now(), servers };
    return servers;
  }
  // The provider failed: keep serving the last good list, otherwise retry soon
  if (iceCache.servers) return iceCache.servers;
  iceCache = { at: Date.now() - ICE_TTL_MS + 30000, servers };
  return servers;
}

const hasTurn = (servers) =>
  servers.some((s) =>
    [].concat(s.urls).some((u) => /^turns?:/i.test(u))
  );

app.get("/ice", async (req, res) => {
  const iceServers = await getIceServers();
  res.set("Cache-Control", "no-store");
  res.json({ iceServers, hasTurn: hasTurn(iceServers) });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: ORIGIN },
  // Tolerate the short stalls that are normal on rural mobile networks
  pingInterval: 10000,
  pingTimeout: 25000,
});

const ROLES = ["health-worker", "doctor"];
const ID_RE = /^[A-Za-z0-9_-]{1,16}$/;

// roomId -> Map(socketId -> { role, clientId, timer })
const rooms = new Map();

const isFraction = (n) => typeof n === "number" && Number.isFinite(n);

function validBox(r) {
  if (!r || typeof r !== "object") return false;
  const { x, y, w, h } = r;
  return (
    [x, y, w, h].every(isFraction) &&
    x >= 0 &&
    y >= 0 &&
    w > 0 &&
    h > 0 &&
    x + w <= 1.001 &&
    y + h <= 1.001
  );
}

function uniqueIds(list) {
  return new Set(list.map((r) => r.id)).size === list.length;
}

// Regions the viewer marked: [{ id, x, y, w, h }], at most MAX_REGIONS (an empty list clears them)
function validRegionList(list) {
  return (
    Array.isArray(list) &&
    list.length <= MAX_REGIONS &&
    list.every((r) => r && ID_RE.test(r.id) && validBox(r)) &&
    uniqueIds(list)
  );
}

// Where the sender's tracker says each region is: [{ id, roi, status }]
function validLiveList(list) {
  return (
    Array.isArray(list) &&
    list.length <= MAX_REGIONS &&
    list.every(
      (r) =>
        r &&
        ID_RE.test(r.id) &&
        validBox(r.roi) &&
        ["tracking", "fixed", "lost"].includes(r.status)
    ) &&
    uniqueIds(list)
  );
}

// Remove a seat for good and tell the other side
function finishLeave(roomId, socketId, role) {
  const members = rooms.get(roomId);
  if (!members || !members.has(socketId)) return;
  clearTimeout(members.get(socketId).timer);
  members.delete(socketId);
  if (members.size === 0) rooms.delete(roomId);
  io.to(roomId).emit("peer-left", { role });
  console.log(`${socketId} left room "${roomId}" (${role})`);
}

function leaveNow(socket) {
  const { roomId, role } = socket.data;
  if (!roomId) return;
  finishLeave(roomId, socket.id, role);
  socket.leave(roomId);
  socket.data.roomId = null;
  socket.data.role = null;
}

io.on("connection", (socket) => {
  console.log("client connected:", socket.id);

  socket.on("join-room", ({ roomId, role, clientId } = {}, ack) => {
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
    const who = typeof clientId === "string" && clientId.length <= 64 ? clientId : null;

    const id = roomId.trim().toLowerCase();
    const members = rooms.get(id) ?? new Map();

    // The same person coming back after a dropped connection takes over their old seat,
    // so the other side never notices and the call keeps going.
    let resumed = false;
    if (who) {
      for (const [sid, m] of members) {
        if (m.clientId === who && m.role === role) {
          clearTimeout(m.timer);
          members.delete(sid);
          const old = io.sockets.sockets.get(sid);
          if (old) {
            old.data.roomId = null;
            old.data.role = null;
            old.leave(id);
          }
          resumed = true;
          break;
        }
      }
    }

    if (members.size >= 2) {
      return reply({ ok: false, error: "This room is full." });
    }
    if ([...members.values()].some((m) => m.role === role)) {
      return reply({
        ok: false,
        error: `The ${role.replace("-", " ")} seat is already taken in this room.`,
      });
    }

    members.set(socket.id, { role, clientId: who, timer: null });
    rooms.set(id, members);
    socket.join(id);
    socket.data.roomId = id;
    socket.data.role = role;

    const peers = [...members.entries()]
      .filter(([sid]) => sid !== socket.id)
      .map(([, m]) => m.role);

    if (!resumed) socket.to(id).emit("peer-joined", { role });
    // We were away long enough for the other person to leave: let this client know
    if (resumed && peers.length === 0) {
      socket.emit("peer-left", { role: role === "doctor" ? "health-worker" : "doctor" });
    }
    console.log(`${socket.id} ${resumed ? "rejoined" : "joined"} room "${id}" as ${role}`);
    reply({ ok: true, roomId: id, peers, resumed });
  });

  // --- WebRTC signalling relay ---
  const relay = (event, payload) => {
    const { roomId } = socket.data;
    if (!roomId) return;
    socket.to(roomId).emit(event, payload);
  };
  socket.on("signal", (payload) => relay("signal", payload));
  socket.on("ready", (payload) => relay("peer-ready", payload));

  // The viewer's marked regions (sent to the camera side, which tracks them)
  socket.on("rois", (payload) => {
    if (!payload || !validRegionList(payload.rois)) return;
    relay("rois", {
      rois: payload.rois.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
    });
  });

  // The camera side's tracker reporting where each region is now
  socket.on("rois-live", (payload) => {
    if (!payload || !validLiveList(payload.rois)) return;
    relay("rois-live", {
      rois: payload.rois.map(({ id, roi, status }) => ({
        id,
        roi: { x: roi.x, y: roi.y, w: roi.w, h: roi.h },
        status,
      })),
    });
  });

    // Chat between the two people in the room (English, Hindi, any text)
  socket.on("chat", (payload) => {
    if (!payload || typeof payload.id !== "string" || payload.id.length > 64) return;
    if (typeof payload.text !== "string") return;
    const text = payload.text.trim().slice(0, 500);
    if (!text) return;
    relay("chat", { id: payload.id, text, role: socket.data.role, ts: Date.now() });
  });

  socket.on("leave-room", () => leaveNow(socket));

  socket.on("disconnect", (reason) => {
    console.log("client disconnected:", socket.id, `(${reason})`);
    const { roomId, role } = socket.data;
    if (!roomId) return;

    const member = rooms.get(roomId)?.get(socket.id);
    if (!member) return;

    const deliberate =
      reason === "client namespace disconnect" || reason === "server namespace disconnect";
    if (deliberate || !member.clientId) {
      finishLeave(roomId, socket.id, role);
      return;
    }
    // A dropped connection: keep the seat for a short time in case they come straight back
    member.timer = setTimeout(() => finishLeave(roomId, socket.id, role), REJOIN_GRACE_MS);
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));