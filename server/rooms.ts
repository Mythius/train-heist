import type { PlayerInfo, RoomSnapshot, RoomStatus, ServerMessage } from "./protocol.ts";
import { createGame, type GameHandler } from "./game.ts";

export const MAX_PLAYERS_LIMIT = 8;
export const MIN_PLAYERS_TO_START = 2;
/** How long a disconnected player's seat is held before they are removed. */
export const RECONNECT_GRACE_MS = 60_000;

export interface Socket {
  send(data: string): unknown;
  close(code?: number, reason?: string): void;
}

export class GameError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.floor(Number(n)) || lo));

export const cleanName = (n: unknown) =>
  (typeof n === "string" ? n.trim().slice(0, 24) : "") || `Player${Math.floor(Math.random() * 9000 + 1000)}`;

export class Player {
  ready = false;
  socket: Socket | null = null;
  roomCode: string | null = null;
  removeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly id: string,
    readonly token: string, // secret; lets the client resume after a dropped connection
    public name: string,
  ) {}

  get connected() {
    return this.socket !== null;
  }

  send(msg: ServerMessage) {
    this.socket?.send(JSON.stringify(msg));
  }
}

export class Room {
  status: RoomStatus = "lobby";
  players: Player[] = []; // join order; players[0] is host
  game: GameHandler | null = null;

  constructor(
    readonly code: string,
    public maxPlayers: number,
    private onEmpty: (room: Room) => void,
  ) {}

  get host() {
    return this.players[0];
  }

  snapshot(): RoomSnapshot {
    return {
      code: this.code,
      status: this.status,
      maxPlayers: this.maxPlayers,
      players: this.players.map(
        (p): PlayerInfo => ({
          id: p.id,
          name: p.name,
          ready: p.ready,
          connected: p.connected,
          isHost: p === this.host,
        }),
      ),
    };
  }

  broadcast(msg: ServerMessage) {
    for (const p of this.players) p.send(msg);
  }

  broadcastUpdate() {
    this.broadcast({ type: "room_update", room: this.snapshot() });
  }

  /** Send each player their own view of the game state. */
  broadcastState() {
    if (!this.game) return;
    for (const p of this.players) p.send({ type: "game_state", state: this.game.stateFor(p.id) });
  }

  add(player: Player) {
    this.players.push(player);
    player.roomCode = this.code;
    player.ready = false;
    this.broadcastUpdate();
  }

  remove(player: Player) {
    const i = this.players.indexOf(player);
    if (i === -1) return;
    this.players.splice(i, 1);
    player.roomCode = null;
    player.ready = false;
    this.game?.onPlayerRemoved?.(player.id);
    if (this.players.length === 0) return this.onEmpty(this);
    this.broadcastUpdate(); // host migrates automatically to the next in join order
  }

  start() {
    this.status = "playing";
    this.game = createGame(this);
    this.broadcast({ type: "game_started" });
    this.broadcastUpdate();
    this.broadcastState();
  }
}

// Unambiguous letters only (no I/O).
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export class Lobby {
  private rooms = new Map<string, Room>();
  private playersById = new Map<string, Player>();
  private playersByToken = new Map<string, Player>();

  get stats() {
    return { rooms: this.rooms.size, players: this.playersById.size };
  }

  // ---- players / sessions ----
  /** Create a new session, or resume one by token (kicking any stale socket). */
  hello(socket: Socket, name: string, token?: string): Player {
    const existing = token ? this.playersByToken.get(token) : undefined;
    if (existing) {
      if (existing.removeTimer) clearTimeout(existing.removeTimer);
      existing.removeTimer = null;
      const old = existing.socket;
      existing.socket = socket;
      if (old && old !== socket) old.close(4000, "Replaced by new connection");
      const room = this.room(existing);
      room?.broadcastUpdate();
      room?.game?.onPlayerConnection?.(existing.id, true);
      return existing;
    }
    const p = new Player(crypto.randomUUID(), crypto.randomUUID(), cleanName(name));
    p.socket = socket;
    this.playersById.set(p.id, p);
    this.playersByToken.set(p.token, p);
    return p;
  }

  /** Socket closed. Hold the seat for a grace period if in a room. */
  disconnect(player: Player, socket: Socket) {
    if (player.socket !== socket) return; // already replaced by a newer connection
    player.socket = null;
    const room = this.room(player);
    if (!room) return this.forget(player);
    room.broadcastUpdate();
    room.game?.onPlayerConnection?.(player.id, false);
    player.removeTimer = setTimeout(() => {
      this.leaveRoom(player);
      this.forget(player);
    }, RECONNECT_GRACE_MS);
  }

  private forget(player: Player) {
    this.playersById.delete(player.id);
    this.playersByToken.delete(player.token);
  }

  // ---- rooms ----
  room(player: Player) {
    return player.roomCode ? this.rooms.get(player.roomCode) : undefined;
  }

  createRoom(player: Player, maxPlayers = 4): Room {
    this.leaveRoom(player);
    const room = new Room(this.newCode(), clamp(maxPlayers, MIN_PLAYERS_TO_START, MAX_PLAYERS_LIMIT), (r) =>
      this.rooms.delete(r.code),
    );
    this.rooms.set(room.code, room);
    room.add(player);
    return room;
  }

  joinRoom(player: Player, code: string): Room {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) throw new GameError("room_not_found", "No room with that code.");
    if (room.players.includes(player)) return room;
    if (room.status !== "lobby") throw new GameError("in_progress", "That game has already started.");
    if (room.players.length >= room.maxPlayers) throw new GameError("room_full", "That room is full.");
    this.leaveRoom(player);
    room.add(player);
    return room;
  }

  leaveRoom(player: Player) {
    this.room(player)?.remove(player);
  }

  private newCode(): string {
    for (;;) {
      let c = "";
      for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
      if (!this.rooms.has(c)) return c;
    }
  }
}
