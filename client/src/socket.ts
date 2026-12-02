import { io, type Socket } from "socket.io-client";
import type { ClientToServer, ServerToClient, Session } from "@ludo/shared";

// VITE_SERVER_URL wins if set (e.g. client on Vercel, server on Render).
// In a production build the page is served by the game server itself, so use the same origin.
// In dev, the server is on port 3001 of the same machine.
const url =
  import.meta.env.VITE_SERVER_URL ??
  (import.meta.env.PROD ? location.origin : `${location.protocol}//${location.hostname}:3001`);
export const socket: Socket<ServerToClient, ClientToServer> = io(url, { transports: ["websocket", "polling"] });

const KEY = "ludo.session";
export const loadSession = (): Session | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
};
export const saveSession = (s: Session) => {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {}
};
export const clearSession = () => {
  try { localStorage.removeItem(KEY); } catch {}
};
export const loadName = () => {
  try { return localStorage.getItem("ludo.name") ?? ""; } catch { return ""; }
};
export const saveName = (n: string) => {
  try { localStorage.setItem("ludo.name", n); } catch {}
};
