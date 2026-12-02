import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type Server as HttpServer } from "node:http";
import cors from "cors";
import express from "express";
import { Server, type Socket } from "socket.io";
import type { Ack, ClientToServer, Role, ServerToClient, Session } from "@ludo/shared";
import { Room, type RoomHooks, type Outcome } from "./room";

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no I, L, O, 0, 1
const CODE_LEN = 6;
const MAX_FAILED_JOINS = 5;
const JOIN_WINDOW_MS = 60_000;

type GameSocket = Socket<ClientToServer, ServerToClient, {}, { code?: string; role?: Role; failedJoins: number[] }>;

export function generateCode(exists: (c: string) => boolean): string {
  for (;;) {
    let c = "";
    for (let i = 0; i < CODE_LEN; i++) c += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!exists(c)) return c;
  }
}

export function createGameServer(opts: { rng?: () => number } = {}) {
  const app = express();
  app.use(cors());
  app.get("/health", (_req, res) => res.json({ ok: true }));

  // Production: serve the built web client from this same server, so one Render service
  // hosts both the game and the page (same origin, no CORS, no second deployment).
  const clientDist = fileURLToPath(new URL("../../client/dist", import.meta.url));
  if (existsSync(join(clientDist, "index.html"))) {
    app.use(express.static(clientDist));
    app.get("*", (_req, res) => res.sendFile(join(clientDist, "index.html")));
  }

  const httpServer: HttpServer = createServer(app);
  const io = new Server<ClientToServer, ServerToClient>(httpServer, { cors: { origin: "*" } });
  const rooms = new Map<string, Room>();

  const hooks: RoomHooks = {
    onUpdate(room) {
      for (const role of ["A", "B"] as Role[]) {
        const s = room.slot(role);
        if (s?.socketId) io.to(s.socketId).emit("room_state", room.view(role));
      }
    },
    onEvent(name, payload) {
      // Resolved per-room below via closure on the room code
      void name;
      void payload;
    },
    onMatchEnd(summary) {
      // No storage: one JSON line per finished match, easy to grep or pipe into a spreadsheet.
      console.log(JSON.stringify(summary));
    },
    onExpire(room, reason) {
      io.to(room.code).emit("room_closed", { reason });
      io.in(room.code).socketsLeave(room.code);
      room.dispose();
      rooms.delete(room.code);
    },
  };

  function makeRoom(code: string, name: string): Room {
    const roomHooks: RoomHooks = {
      ...hooks,
      onEvent: (event, payload) => (io.to(code) as any).emit(event, payload),
    };
    return new Room(code, name, roomHooks, opts.rng);
  }

  function attach(socket: GameSocket, room: Room, role: Role) {
    socket.data.code = room.code;
    socket.data.role = role;
    socket.join(room.code);
    room.connect(role, socket.id);
  }

  function session(room: Room, role: Role): Session {
    return { code: room.code, token: room.slot(role)!.token, role };
  }

  const act = (socket: GameSocket, cb: (r: Ack) => void, fn: (room: Room, role: Role) => Outcome) => {
    const room = socket.data.code ? rooms.get(socket.data.code) : undefined;
    const role = socket.data.role;
    if (typeof cb !== "function") return;
    if (!room || !role || room.slot(role)?.socketId !== socket.id) return cb({ ok: false, error: "Not in a room" });
    const r = fn(room, role);
    cb(r.ok ? { ok: true } : { ok: false, error: r.error });
  };

  io.on("connection", (raw) => {
    const socket = raw as GameSocket;
    socket.data.failedJoins = [];

    const tooManyFailures = () => {
      const now = Date.now();
      socket.data.failedJoins = socket.data.failedJoins.filter((t) => now - t < JOIN_WINDOW_MS);
      return socket.data.failedJoins.length >= MAX_FAILED_JOINS;
    };
    const recordFailure = () => socket.data.failedJoins.push(Date.now());

    socket.on("create_room", (p, cb) => {
      if (typeof cb !== "function") return;
      if (socket.data.code) return cb({ ok: false, error: "Already in a room" });
      const code = generateCode((c) => rooms.has(c));
      const room = makeRoom(code, String(p?.name ?? "").trim());
      rooms.set(code, room);
      attach(socket, room, "A");
      cb({ ok: true, session: session(room, "A") });
    });

    socket.on("join_room", (p, cb) => {
      if (typeof cb !== "function") return;
      if (socket.data.code) return cb({ ok: false, error: "Already in a room" });
      if (tooManyFailures()) return cb({ ok: false, error: "Too many attempts, wait a minute" });
      const code = String(p?.code ?? "").trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        recordFailure();
        return cb({ ok: false, error: "Invalid room code" });
      }
      const j = room.join(String(p?.name ?? "").trim());
      if ("error" in j) {
        recordFailure();
        return cb({ ok: false, error: j.error });
      }
      attach(socket, room, "B");
      io.to(room.slot("A")!.socketId ?? "").emit("player_joined", { name: room.slot("B")!.name });
      cb({ ok: true, session: session(room, "B") });
    });

    socket.on("resume_session", (p, cb) => {
      if (typeof cb !== "function") return;
      const room = rooms.get(String(p?.code ?? "").toUpperCase());
      const role = room?.roleForToken(String(p?.token ?? ""));
      if (!room || !role || room.slot(role)?.left) {
        recordFailure();
        return cb({ ok: false, error: "Session expired" });
      }
      const old = room.slot(role)!.socketId;
      if (old && old !== socket.id) io.in(old).socketsLeave(room.code);
      attach(socket, room, role);
      cb({ ok: true, session: session(room, role) });
    });

    socket.on("start_game", (cb) => act(socket, cb, (room, role) => room.start(role)));
    socket.on("roll_dice", (cb) => act(socket, cb, (room, role) => room.roll(role)));
    socket.on("move_token", (p, cb) =>
      act(socket, cb, (room, role) => room.move(role, Number(p?.token))),
    );
    socket.on("flip_request", (cb) => {
      const room = socket.data.code ? rooms.get(socket.data.code) : undefined;
      const role = socket.data.role;
      if (typeof cb !== "function") return;
      if (!room || !role) return cb({ ok: false, error: "Not in a room" });
      const r = room.flip(role);
      cb(r.ok ? { ok: true } : { ok: false, error: r.error });
    });
    socket.on("rematch_request", (cb) => act(socket, cb, (room, role) => room.requestRematch(role)));
    socket.on("exit_game", (cb) => {
      act(socket, cb, (room, role) => room.exit(role));
      socket.data.code = undefined;
      socket.data.role = undefined;
    });

    socket.on("disconnect", () => {
      const room = socket.data.code ? rooms.get(socket.data.code) : undefined;
      if (room && socket.data.role) room.disconnect(socket.data.role, socket.id);
    });
  });

  return { app, httpServer, io, rooms };
}
