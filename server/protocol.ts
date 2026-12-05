// Wire protocol shared by server (and importable by a client). All messages are JSON.

export interface PlayerInfo {
  id: string;
  name: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

export type RoomStatus = "lobby" | "playing";

export interface RoomSnapshot {
  code: string;
  status: RoomStatus;
  maxPlayers: number;
  players: PlayerInfo[];
}

// ---- Client -> Server ----
export type ClientMessage =
  | { type: "hello"; name: string; token?: string } // must be first; token resumes a session
  | { type: "create_room"; maxPlayers?: number }
  | { type: "join_room"; code: string }
  | { type: "leave_room" }
  | { type: "set_name"; name: string }
  | { type: "set_ready"; ready: boolean }
  | { type: "start_game" } // host only
  | { type: "game_action"; action: unknown } // forwarded to the game handler
  | { type: "chat"; text: string }
  | { type: "relay"; data: unknown } // real-time game sync: passed on to everyone else in the room
  | { type: "ping" };

// ---- Server -> Client ----
export type ServerMessage =
  | { type: "welcome"; playerId: string; token: string; name: string; room: RoomSnapshot | null }
  | { type: "room_update"; room: RoomSnapshot }
  | { type: "left_room" }
  | { type: "game_started" }
  | { type: "game_state"; state: unknown }
  | { type: "chat"; from: string; name: string; text: string }
  | { type: "relay"; from: string; data: unknown }
  | { type: "error"; code: string; message: string }
  | { type: "pong" };
