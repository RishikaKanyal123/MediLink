import { io } from "socket.io-client";

export const SERVER_URL =
  import.meta.env.VITE_SERVER_URL || "http://localhost:5000";

// One shared connection for the whole app
export const socket = io(SERVER_URL);