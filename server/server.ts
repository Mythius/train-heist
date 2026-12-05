import { join, normalize } from "node:path";
import type { ClientMessage, ServerMessage } from "./protocol.ts";
import { cleanName, GameError, Lobby, MIN_PLAYERS_TO_START, type Player } from "./rooms.ts";

const PUBLIC_DIR = join(import.meta.dir, "..", "public");
const MAX_MESSAGE_BYTES = 16 * 1024;
const MSGS_PER_SECOND = 60; // real-time play sends ~15-20 state updates a second, plus events

interface SocketData {
  player: Player | null;
  windowStart: number;
  count: number;
}

type WS = Bun.ServerWebSocket<SocketData>;

const err = (code: string, message: string): ServerMessage => ({ type: "error", code, message });
const sendTo = (ws: WS, m: ServerMessage): void => void ws.send(JSON.stringify(m));

export function startServer(port = Number(process.env.PORT) || 3000) {
  const lobby = new Lobby();

  const server = Bun.serve<SocketData>({
    port,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (url.pathname === "/ws") {
        if (server.upgrade(req, { data: { player: null, windowStart: 0, count: 0 } })) return;
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      if (url.pathname === "/health") return Response.json({ ok: true, ...lobby.stats });

      // Static files from /public (guarded against path traversal)
      const rel = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
      if (rel.includes("..")) return new Response("Forbidden", { status: 403 });
      const file = Bun.file(join(PUBLIC_DIR, rel));
      return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
    },

    websocket: {
      maxPayloadLength: MAX_MESSAGE_BYTES,
      idleTimeout: 60, // seconds; Bun auto-pings, clients may also send {type:"ping"}
      message(ws, raw) {
        const d = ws.data;
        const now = Date.now();
        if (now - d.windowStart > 1000) {
          d.windowStart = now;
          d.count = 0;
        }
        if (++d.count > MSGS_PER_SECOND) return sendTo(ws, err("rate_limited", "Slow down."));

        let msg: ClientMessage;
        try {
          msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
          if (typeof msg?.type !== "string") throw new Error();
        } catch {
          return sendTo(ws, err("bad_message", "Invalid JSON."));
        }

        try {
          handle(ws, msg);
        } catch (e) {
          if (e instanceof GameError) sendTo(ws, err(e.code, e.message));
          else if (e instanceof Error) sendTo(ws, err("rejected", e.message));
          else throw e;
        }
      },
      close(ws) {
        if (ws.data.player) lobby.disconnect(ws.data.player, ws);
      },
    },
  });

  function handle(ws: WS, msg: ClientMessage) {
    if (msg.type === "ping") return sendTo(ws, { type: "pong" });

    if (msg.type === "hello") {
      if (ws.data.player) throw new GameError("already_hello", "Already identified.");
      const p = (ws.data.player = lobby.hello(ws, msg.name, msg.token));
      const room = lobby.room(p);
      p.send({ type: "welcome", playerId: p.id, token: p.token, name: p.name, room: room?.snapshot() ?? null });
      if (room?.game) p.send({ type: "game_state", state: room.game.stateFor(p.id) });
      return;
    }

    const p = ws.data.player;
    if (!p) throw new GameError("no_hello", "Send hello first.");
    const room = lobby.room(p);

    switch (msg.type) {
      case "create_room":
        lobby.createRoom(p, msg.maxPlayers);
        return;
      case "join_room":
        lobby.joinRoom(p, String(msg.code ?? ""));
        return;
      case "leave_room":
        lobby.leaveRoom(p);
        p.send({ type: "left_room" });
        return;
      case "set_name":
        p.name = cleanName(msg.name);
        room?.broadcastUpdate();
        return;
      case "set_ready":
        if (!room) throw new GameError("not_in_room", "Join a room first.");
        if (room.status !== "lobby") return;
        p.ready = !!msg.ready;
        room.broadcastUpdate();
        return;
      case "start_game":
        if (!room) throw new GameError("not_in_room", "Join a room first.");
        if (room.host !== p) throw new GameError("not_host", "Only the host can start.");
        if (room.status !== "lobby") throw new GameError("in_progress", "Already started.");
        if (room.players.length < MIN_PLAYERS_TO_START)
          throw new GameError("too_few", `Need at least ${MIN_PLAYERS_TO_START} players.`);
        if (room.players.some((x) => x !== p && !x.ready)) throw new GameError("not_ready", "Everyone must be ready.");
        room.start();
        return;
      case "game_action":
        if (!room?.game) throw new GameError("no_game", "No game in progress.");
        room.game.onAction(p.id, msg.action);
        return;
      case "relay": {
        // Real-time play (each player simulates their own crew member and sends its state):
        // pass it on to the others in the room, tagged with who it's from.
        if (!room) throw new GameError("not_in_room", "Join a room first.");
        const out = JSON.stringify({ type: "relay", from: p.id, data: msg.data });
        for (const other of room.players) if (other !== p) other.socket?.send(out);
        return;
      }
      case "chat": {
        if (!room) throw new GameError("not_in_room", "Join a room first.");
        const text = String(msg.text ?? "").slice(0, 500);
        if (text) room.broadcast({ type: "chat", from: p.id, name: p.name, text });
        return;
      }
      default:
        throw new GameError("unknown_type", "Unknown message type.");
    }
  }

  console.log(`Server listening on http://localhost:${server.port} (ws path: /ws)`);
  return server;
}
