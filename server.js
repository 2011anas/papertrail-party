const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));
app.get("/health", (_, res) => res.json({ ok: true, game: "Papertrail Party" }));

const rooms = new Map();
const MAX_PLAYERS = 10;
const MIN_PLAYERS = 2;

function code() {
  let value;
  do { value = crypto.randomBytes(3).toString("hex").toUpperCase(); }
  while (rooms.has(value));
  return value;
}
function cleanName(value) {
  return String(value || "Player").trim().replace(/[<>]/g, "").slice(0, 18) || "Player";
}
function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected })),
    submitted: room.submissions.size,
    total: room.players.length,
    step: room.step,
    maxSteps: room.maxSteps,
    settings: room.settings
  };
}
function emitRoom(room) {
  io.to(room.code).emit("room:update", publicRoom(room));
}
function playerFor(room, socketId) {
  return room.players.find(p => p.id === socketId);
}
function sendPrivateTask(room, player) {
  if (room.phase === "writing") {
    playerSocket(player.id)?.emit("task", { type: "write", title: "Write the opening line", instruction: "Invent a short, surprising sentence. Keep it drawable." });
    return;
  }
  if (room.phase !== "playing") return;
  const bookIndex = ((room.players.findIndex(p => p.id === player.id) - room.step) % room.players.length + room.players.length) % room.players.length;
  const book = room.books[bookIndex];
  const previous = book.entries[book.entries.length - 1];
  const type = room.step % 2 === 1 ? "draw" : "caption";
  playerSocket(player.id)?.emit("task", {
    type,
    title: type === "draw" ? "Draw what you read" : "Describe what you see",
    instruction: type === "draw" ? "Turn the sentence into a drawing. Don't add words." : "Describe the drawing in one short sentence. Don't guess the original.",
    previous: type === "draw" ? previous.text : null,
    image: type === "caption" ? previous.image : null,
    step: room.step
  });
}
function playerSocket(id) {
  return io.sockets.sockets.get(id);
}
function beginWriting(room) {
  room.phase = "writing";
  room.submissions = new Map();
  room.players.forEach(p => sendPrivateTask(room, p));
  emitRoom(room);
}
function beginStep(room) {
  room.phase = "playing";
  room.submissions = new Map();
  room.players.forEach(p => sendPrivateTask(room, p));
  emitRoom(room);
}
function finishWriting(room) {
  room.players.forEach((p, i) => {
    const text = room.submissions.get(p.id);
    room.books[i] = { owner: p.name, entries: [{ type: "text", text, by: p.name }] };
  });
  room.step = 1;
  beginStep(room);
}
function finishStep(room) {
  for (const [playerId, payload] of room.submissions.entries()) {
    const playerIndex = room.players.findIndex(p => p.id === playerId);
    const bookIndex = ((playerIndex - room.step) % room.players.length + room.players.length) % room.players.length;
    const player = room.players[playerIndex];
    room.books[bookIndex].entries.push({
      type: room.step % 2 === 1 ? "image" : "text",
      text: payload.text || "",
      image: payload.image || "",
      by: player.name
    });
  }
  if (room.step >= room.maxSteps) {
    room.phase = "reveal";
    emitRoom(room);
    io.to(room.code).emit("reveal", room.books);
  } else {
    room.step += 1;
    beginStep(room);
  }
}

io.on("connection", socket => {
  socket.on("room:create", ({ name, playerKey } = {}, ack = () => {}) => {
    const roomCode = code();
    const player = { id: socket.id, key: playerKey || crypto.randomUUID(), name: cleanName(name), connected: true };
    const room = {
      code: roomCode, hostId: socket.id, players: [player], phase: "lobby",
      submissions: new Map(), books: [], step: 0, maxSteps: 4,
      settings: { maxPlayers: MAX_PLAYERS }
    };
    rooms.set(roomCode, room);
    socket.join(roomCode);
    ack({ ok: true, code: roomCode, playerId: socket.id });
    emitRoom(room);
  });

  socket.on("room:join", ({ code: rawCode, name, playerKey } = {}, ack = () => {}) => {
    const roomCode = String(rawCode || "").trim().toUpperCase();
    const room = rooms.get(roomCode);
    if (!room) return ack({ ok: false, error: "Room not found. Check the code." });
    if (room.phase !== "lobby") return ack({ ok: false, error: "This game has already started." });
    if (room.players.length >= MAX_PLAYERS) return ack({ ok: false, error: "This room is full (10 players maximum)." });
    const player = { id: socket.id, key: playerKey || crypto.randomUUID(), name: cleanName(name), connected: true };
    room.players.push(player);
    socket.join(roomCode);
    ack({ ok: true, code: roomCode, playerId: socket.id });
    emitRoom(room);
  });

  socket.on("game:start", ({ rounds } = {}, ack = () => {}) => {
    const room = [...rooms.values()].find(r => r.hostId === socket.id);
    if (!room) return ack({ ok: false, error: "Only the host can start." });
    if (room.players.length < MIN_PLAYERS) return ack({ ok: false, error: "You need at least 2 players." });
    const selectedRounds = Number(rounds);
    if (!Number.isInteger(selectedRounds) || selectedRounds < 1 || selectedRounds > 8) {
      return ack({ ok: false, error: "Choose between 1 and 8 rounds." });
    }
    room.maxSteps = selectedRounds;
    room.books = [];
    beginWriting(room);
    ack({ ok: true });
  });

  socket.on("submission:send", (payload = {}, ack = () => {}) => {
    const room = [...rooms.values()].find(r => r.players.some(p => p.id === socket.id));
    if (!room || !["writing", "playing"].includes(room.phase)) return ack({ ok: false, error: "No active turn." });
    if (room.submissions.has(socket.id)) return ack({ ok: false, error: "You already submitted this turn." });
    if (room.phase === "writing") {
      const text = String(payload.text || "").trim().slice(0, 160);
      if (!text) return ack({ ok: false, error: "Write something first." });
      room.submissions.set(socket.id, text);
    } else if (room.step % 2 === 1) {
      const image = String(payload.image || "");
      if (!image.startsWith("data:image/png;base64,") || image.length > 1200000) return ack({ ok: false, error: "Please submit a drawing (maximum 900 KB)." });
      room.submissions.set(socket.id, { image });
    } else {
      const text = String(payload.text || "").trim().slice(0, 160);
      if (!text) return ack({ ok: false, error: "Write a caption first." });
      room.submissions.set(socket.id, { text });
    }
    ack({ ok: true });
    const progress = { submitted: room.submissions.size, total: room.players.length, phase: room.phase, step: room.step };
    // Send directly to every currently connected player, rather than relying only on room membership.
    room.players.forEach(p => playerSocket(p.id)?.emit("progress", progress));
    if (room.submissions.size === room.players.length) {
      if (room.phase === "writing") finishWriting(room);
      else finishStep(room);
    }
  });

  socket.on("room:leave", () => leaveRoom(socket));
  socket.on("disconnect", () => leaveRoom(socket));
  function leaveRoom(s) {
    for (const [roomCode, room] of rooms.entries()) {
      const index = room.players.findIndex(p => p.id === s.id);
      if (index === -1) continue;
      room.players[index].connected = false;
      if (room.phase === "lobby") {
        room.players.splice(index, 1);
        if (!room.players.length) rooms.delete(roomCode);
        else {
          if (room.hostId === s.id) room.hostId = room.players[0].id;
          emitRoom(room);
        }
      } else {
        emitRoom(room);
      }
      break;
    }
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`Papertrail Party running on http://localhost:${PORT}`));
