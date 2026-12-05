// =============================================================================
// net.js — talking to the game server (server/server.ts) over a WebSocket.
//
//   const net = new Net();
//   net.onRoom = (room) => {...};          // room code, players (id, name, isHost, connected)
//   net.onRelay = (fromId, data) => {...}; // a message from another player in the room
//   net.onStatus = (text) => {...};        // "connecting…", errors, etc.
//   net.connect(name).then(() => net.join("ABCD") or net.create());
//   net.relay({ ... });                    // to everyone else in the room
//
// Reconnects by itself (the server keeps your seat for a minute).
// =============================================================================

class Net {
  constructor() {
    this.ws = null;
    this.id = null;            // my player id
    this.room = null;          // { code, players: [{ id, name, isHost, connected }] }
    this.rtt = 0.1;            // round trip, seconds (measured with pings)
    this.onRoom = () => {};
    this.onRelay = () => {};
    this.onStatus = () => {};
    this._token = sessionStorage.getItem("netToken") || undefined;
    this._name = "";
    this._wantRoom = null;     // { create: true } or { code }
    this._closedByUs = false;
  }

  get connected() { return !!this.ws && this.ws.readyState === 1 && !!this.id; }
  get inRoom() { return this.connected && !!this.room; }
  get isHost() { return !!this.room && this.room.players.length > 0 && this.room.players[0].id === this.id; }
  nameOf(id) { const p = this.room && this.room.players.find((q) => q.id === id); return p ? p.name : "?"; }

  connect(name) {
    this._name = name;
    return new Promise((resolve) => {
      const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
      this.onStatus("Connecting…");
      const ws = (this.ws = new WebSocket(url));
      ws.onopen = () => ws.send(JSON.stringify({ type: "hello", name, token: this._token }));
      ws.onmessage = (e) => {
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.type === "welcome") {
          this.id = m.playerId; this._token = m.token;
          sessionStorage.setItem("netToken", m.token);
          if (m.room) this._setRoom(m.room);
          else if (this._wantRoom) this._requestRoom();
          this.onStatus(this.room ? "" : "Connected");
          resolve();
        } else if (m.type === "room_update") this._setRoom(m.room);
        else if (m.type === "left_room") this._setRoom(null);
        else if (m.type === "relay") this.onRelay(m.from, m.data);
        else if (m.type === "pong") this.rtt += (Math.min(2, (performance.now() - this._pingAt) / 1000) - this.rtt) * 0.3;
        else if (m.type === "error") {
          if (m.code === "rate_limited") return;
          this.onStatus(m.message);
          if (m.code === "room_not_found") this._wantRoom = null;
        }
      };
      ws.onclose = () => {
        this.id = null;
        if (this._closedByUs) return;
        this.onStatus("Connection lost — reconnecting…");
        setTimeout(() => this.connect(this._name), 2000);
      };
      clearInterval(this._pinger);
      this._pinger = setInterval(() => {
        if (!this.connected) return;
        this._pingAt = performance.now();
        this.ws.send(JSON.stringify({ type: "ping" }));
      }, 2000);
    });
  }

  /** Make a new room (you're its host). */
  create() { this._wantRoom = { create: true }; if (this.connected) this._requestRoom(); }
  /** Join a friend's room by its 4-letter code. */
  join(code) { this._wantRoom = { code: String(code).trim().toUpperCase() }; if (this.connected) this._requestRoom(); }
  leave() { this._wantRoom = null; if (this.connected) this.ws.send(JSON.stringify({ type: "leave_room" })); }

  _requestRoom() {
    const w = this._wantRoom;
    if (!w) return;
    if (w.create) this.ws.send(JSON.stringify({ type: "create_room", maxPlayers: 4 }));
    else this.ws.send(JSON.stringify({ type: "join_room", code: w.code }));
  }

  _setRoom(room) {
    this.room = room;
    if (room) this._wantRoom = { code: room.code }; // after a reconnect, rejoin the same room
    this.onRoom(room);
  }

  /** Send to everyone else in the room. */
  relay(data) {
    if (this.inRoom) this.ws.send(JSON.stringify({ type: "relay", data }));
  }
}
