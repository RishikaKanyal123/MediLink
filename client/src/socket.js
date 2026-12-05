import { io } from "socket.io-client";

// Where the signalling server lives. Set VITE_SERVER_URL when the website and the server
// are hosted separately (for example https://medilink-server.onrender.com).
// With nothing set, the server is assumed to run on port 5000 of the same machine that
// served the page, so opening the app from a phone on your Wi-Fi works as well.
export const SERVER_URL =
  import.meta.env.VITE_SERVER_URL ||
  `${window.location.protocol}//${window.location.hostname}:5000`;

// One shared connection for the whole app. It reconnects on its own after a drop.
export const socket = io(SERVER_URL, {
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  timeout: 10000,
});