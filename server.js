const http = require("http");
const { WebSocketServer } = require("ws");

const PORT = process.env.PORT || 8080;
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // No 0/O/1/I confusion
const CODE_LENGTH = 5;

// rooms: Map<code, { host: ws, guest: ws | null, createdAt: number }>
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

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(`Stranometr Relay OK. Active rooms: ${rooms.size}\n`);
});

const wss = new WebSocketServer({ server });

wss.on("connection", (ws) => {
  ws.roomCode = null;
  ws.role = null;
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
      rooms.set(code, { host: ws, guest: null, createdAt: Date.now() });
      ws.roomCode = code;
      ws.role = "host";
      ws.send(`__ROOM__:${code}`);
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
      if (room.guest && room.guest.readyState === 1) {
        ws.send("__ERR__:В комнате уже есть второй игрок.");
        ws.close();
        return;
      }
      room.guest = ws;
      ws.roomCode = code;
      ws.role = "guest";
      room.host.send("__PEER_JOINED__");
      ws.send("__JOINED__");
      return;
    }

    // Relay game messages between host and guest
    if (!ws.roomCode) return;
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    const peer = ws.role === "host" ? room.guest : room.host;
    if (peer && peer.readyState === 1) {
      peer.send(text);
    }
  });

  ws.on("close", () => {
    if (!ws.roomCode) return;
    const room = rooms.get(ws.roomCode);
    if (!room) return;
    const peer = ws.role === "host" ? room.guest : room.host;
    if (peer && peer.readyState === 1) {
      peer.send("__PEER_LEFT__");
      peer.close();
    }
    rooms.delete(ws.roomCode);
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
