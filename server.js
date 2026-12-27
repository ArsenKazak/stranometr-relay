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

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  ws.roomCode = null;
  ws.role = null;
  ws.playerId = 0;
  ws.isAlive = true;

  ws.on("pong", () => {
    ws.isAlive = true;
  });

  ws.on("message", (raw) => {
    const text = raw.toString("utf8").trim();
    if (!text) return;

    // Control commands before/during pairing
    if (text === "__HOST__") {
      const code = generateCode();
      const room = {
        host: ws,
        guests: new Map(),
        nextPlayerId: 2,
        inGame: false,
        createdAt: Date.now(),
      };
      rooms.set(code, room);
      ws.roomCode = code;
      ws.role = "host";
      ws.playerId = 1;
      ws.send(`__ROOM__:${code}`);
      broadcastPlayers(room);
      return;
    }

    if (text.startsWith("__JOIN__:")) {
      const code = text.slice("__JOIN__:".length).trim().toUpperCase();
      const room = rooms.get(code);
      if (!room || !room.host || room.host.readyState !== 1) {
        ws.send("__ERR__:Комната с таким кодом не найдена.");
        ws.close();
        return;
      }
      if (room.inGame) {
        ws.send("__ERR__:Игра в этой комнате уже началась.");
        ws.close();
        return;
      }
      pruneClosedGuests(room);
      if (1 + room.guests.size >= MAX_PLAYERS) {
        ws.send(`__ERR__:В комнате уже максимум игроков (${MAX_PLAYERS}).`);
        ws.close();
        return;
      }
      const playerId = room.nextPlayerId++;
      room.guests.set(playerId, ws);
      ws.roomCode = code;
      ws.role = "guest";
      ws.playerId = playerId;
      ws.send(`__JOINED__:${playerId}`);
      room.host.send(`__PEER_JOINED__:${playerId}`);
      broadcastPlayers(room);
      return;
    }

    if (!ws.roomCode) return;
    const room = rooms.get(ws.roomCode);
    if (!room) return;

    if (ws.role === "host") {
      if (text === "__START__") {
        room.inGame = true;
        return;
      }
      if (text === "__UNLOCK__") {
        room.inGame = false;
        return;
      }
      if (text.startsWith("__TO__:")) {
        const sep = text.indexOf(":", 7);
        if (sep > 7) {
          const targetId = Number(text.slice(7, sep));
          const payload = text.slice(sep + 1);
          const targetWs = room.guests.get(targetId);
          if (targetWs && targetWs.readyState === 1) {
            targetWs.send(payload);
          }
        }
        return;
      }
      for (const guestWs of room.guests.values()) {
        if (guestWs && guestWs.readyState === 1) {
          guestWs.send(text);
        }
      }
      return;
    }

    // Guest -> Host
    if (room.host && room.host.readyState === 1) {
      room.host.send(text);
    }
  });

  ws.on("close", () => {
    if (!ws.roomCode) return;
    const room = rooms.get(ws.roomCode);
    if (!room) return;

    if (ws.role === "host") {
      for (const guestWs of room.guests.values()) {
        if (guestWs && guestWs.readyState === 1) {
          guestWs.send("__HOST_LEFT__");
          guestWs.close();
        }
      }
      rooms.delete(ws.roomCode);
      return;
    }

    if (ws.role === "guest") {
      room.guests.delete(ws.playerId);
      if (room.host && room.host.readyState === 1) {
        room.host.send(`__PEER_LEFT__:${ws.playerId}`);
        broadcastPlayers(room);
      }
    }
  });
});

// Keep-alive ping every 25s so mobile NAT / Render proxy doesn't drop idle sockets
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 25000);

server.listen(PORT, () => {
  console.log(`Stranometr WebSocket relay listening on port ${PORT}`);
});
