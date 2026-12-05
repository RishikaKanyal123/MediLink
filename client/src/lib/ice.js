import { SERVER_URL } from "../socket";

const FALLBACK = [{ urls: "stun:stun.l.google.com:19302" }];

// Asks the server for the STUN/TURN list (so TURN passwords never sit in the website code).
// If the server cannot answer in time, calls still work on easy networks with STUN only.
export async function loadIceServers() {
  try {
    const res = await fetch(`${SERVER_URL}/ice`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return { servers: data.iceServers, hasTurn: Boolean(data.hasTurn), source: "server" };
    }
  } catch (err) {
    console.warn("Could not load ICE servers, using STUN only:", err);
  }
  return { servers: FALLBACK, hasTurn: false, source: "fallback" };
}