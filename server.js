const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No 0/O/1/I confusion
const CODE_LENGTH = 5;
const MAX_PLAYERS = 10;

// rooms: Map<code, { host: ws, guests: Map<number, ws>, nextPlayerId: number, inGame: boolean, createdAt: number }>
const rooms = new Map();

function generateCode() {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = "";
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-CODE_LENGTH);
}

function pruneClosedGuests(room) {
  for (const [id, guestWs] of room.guests.entries()) {
    if (!guestWs || guestWs.readyState !== 1) {
      room.guests.delete(id);
    }
  }
}

function broadcastPlayers(room) {
  pruneClosedGuests(room);
  const playerIds = [1, ...Array.from(room.guests.keys()).sort((a, b) => a - b)];
  const msg = `__PLAYERS__:${playerIds.length}:${playerIds.join(",")}`;
  if (room.host && room.host.readyState === 1) {
    room.host.send(msg);
  }
  for (const guestWs of room.guests.values()) {
    if (guestWs && guestWs.readyState === 1) {
      guestWs.send(msg);
    }
  }
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(`Stranometr Relay OK. Active rooms: ${rooms.size}\n`);
});
