import { useCallback, useEffect, useRef, useState } from "react";
import type { Ack, RoomView, Session } from "@ludo/shared";
import { clearSession, loadSession, saveSession, socket } from "./socket";

let clockOffset = 0;
export const serverNow = () => Date.now() + clockOffset;

/** Re-render on an interval (for countdowns). */
export function useTick(ms = 100) {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

const call = <T = {}>(ev: string, payload?: unknown) =>
  new Promise<Ack<T>>((resolve) => {
    const timeout = setTimeout(() => resolve({ ok: false, error: "Server not responding" }), 8000);
    const cb = (r: Ack<T>) => {
      clearTimeout(timeout);
      resolve(r);
    };
    if (!socket.connected) {
      clearTimeout(timeout);
      return resolve({ ok: false, error: "Not connected to the server" });
    }
    (socket as any).emit(ev, ...(payload === undefined ? [cb] : [payload, cb]));
  });

export function useGame() {
  const [view, setView] = useState<RoomView | null>(null);
  const [online, setOnline] = useState(socket.connected);
  const [booting, setBooting] = useState(!!loadSession());
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>();

  const flash = useCallback((m: string) => {
    setNotice(m);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  }, []);

  useEffect(() => {
    const resume = () => {
      const s = loadSession();
      if (!s) return setBooting(false);
      socket.emit("resume_session", { code: s.code, token: s.token }, (r) => {
        if (!r.ok) {
          clearSession();
          setView(null);
        }
        setBooting(false);
      });
    };
    const onConnect = () => {
      setOnline(true);
      resume();
    };
    const onDisconnect = () => setOnline(false);
    const onState = (v: RoomView) => {
      clockOffset = v.serverNow - Date.now();
      setView(v);
    };
    const onClosed = ({ reason }: { reason: string }) => {
      clearSession();
      setView(null);
      flash(reason);
    };
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("room_state", onState);
    socket.on("room_closed", onClosed);
    if (socket.connected) onConnect();
    else if (!loadSession()) setBooting(false);
    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("room_state", onState);
      socket.off("room_closed", onClosed);
    };
  }, [flash]);

  const enter = async (ev: "create_room" | "join_room", payload: unknown): Promise<string | null> => {
    const r = await call<{ session: Session }>(ev, payload);
    if (!r.ok) return r.error;
    saveSession(r.session);
    return null;
  };

  return {
    view,
    online,
    booting,
    notice,
    flash,
    create: (name: string) => enter("create_room", { name }),
    join: (code: string, name: string) => enter("join_room", { code, name }),
    start: () => call("start_game"),
    roll: () => call("roll_dice"),
    move: (token: number) => call("move_token", { token }),
    flip: () => call("flip_request"),
    rematch: () => call("rematch_request"),
    exit: async () => {
      await call("exit_game");
      clearSession();
      setView(null);
    },
  };
}

export type Game = ReturnType<typeof useGame>;
