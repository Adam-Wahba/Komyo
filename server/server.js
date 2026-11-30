const http = require("http");
const fs = require("fs");
const path = require("path");
const { Server } = require("socket.io");
const database = require("./database");

// Part 1: HTTP. Any phone that opens the address gets the chat page
const server = http.createServer((req, res) => {
  if (req.url === "/logo.png") {
    const logo = path.join(__dirname, "..", "client", "logo.png");
    fs.readFile(logo, (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(data);
    });
    return;
  }
  const file = path.join(__dirname, "..", "client", "index.html");
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(500); res.end("cannot read index.html"); return; }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(data);
  });
});

// Part 2: Socket.IO. The always-open line to each phone
// maxHttpBufferSize: the biggest frame a phone may send. Default is 1 MB; photos need a bit more room.
const io = new Server(server, { maxHttpBufferSize: 2e6 });
const users = Object.create(null); // name -> that phone's connection

io.on("connection", (socket) => {
  socket.on("message", (m) => {
    if (!m || typeof m !== "object" || Array.isArray(m)) {
      socket.emit("message", { type: "error", reason: "Message must be a JSON object." });
      return;
    }
    if (m.type === "register") {
      const result = database.register(m.from, m.password);
      socket.emit("message", result.ok
        ? { type: "registered", user: result.username }
        : { type: "error", reason: result.reason });
    }
    else if (m.type === "login") {
      const username = database.authenticate(m.from, m.password);
      if (!username) {
        socket.emit("message", { type: "error", reason: "Invalid username or password." });
        return;
      }

      // Replace an older connection for the same account so one username has one active socket.
      const previousSocket = users[username];
      if (previousSocket && previousSocket !== socket) previousSocket.disconnect(true);
      users[username] = socket;
      socket.data.name = username;
      socket.emit("message", { type: "login_ok", to: username, online: Object.keys(users) });
      socket.emit("message", { type: "history", messages: database.history(username) });
      // Unacknowledged messages stay pending in SQLite until the recipient confirms them.
      for (const missedMessage of database.undelivered(username)) {
        socket.emit("message", { type: "msg", ...missedMessage });
      }
    }
    else if (m.type === "msg") {
      if (!socket.data.name) {
        socket.emit("message", { type: "error", reason: "Log in before sending messages." });
        return;
      }
      for (const f of ["id", "from", "to", "text", "time"]) {
        if (m[f] === undefined || m[f] === null || m[f] === "") {
          socket.emit("message", { type: "error", reason: "missing field: " + f });
          return;
        }
      }
      const recipient = database.resolveUsername(m.to);
      if (m.from !== socket.data.name || typeof m.text !== "string" || !recipient || !Number.isFinite(m.time)) {
        socket.emit("message", { type: "error", reason: "Invalid sender, recipient, message, or time." });
        return;
      }
      // Adam (Protocol 1): a photo is sent as text starting with "data:". Only real JPEG/PNG/WebP pictures are allowed.
      if (m.text.startsWith("data:") && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(m.text)) {
        socket.emit("message", { type: "error", reason: "Invalid photo." });
        return;
      }
      if (m.replyTo !== undefined && m.replyTo !== null && typeof m.replyTo !== "string") {
        socket.emit("message", { type: "error", reason: "Invalid reply reference." });
        return;
      }
      const message = { ...m, from: socket.data.name, to: recipient };
      let saved;
      try {
        saved = database.saveMessage(message);
      } catch (error) {
        console.error("Could not save message:", error);
        socket.emit("message", { type: "error", reason: "Message could not be saved." });
        return;
      }
      socket.emit("message", { type: "ack", id: m.id, from: "server" });
      // Retried IDs are acknowledged but never inserted or forwarded twice.
      if (!saved) return;
      const target = users[recipient];
      if (target) target.emit("message", message);
    }
    else if (m.type === "ack") {
      if (!socket.data.name || typeof m.id !== "string") return;
      const senderName = database.acknowledge(m.id, socket.data.name);
      const sender = senderName && users[senderName];
      if (sender) sender.emit("message", { type: "ack", id: m.id, from: socket.data.name });
    }
    else if (m.type === "typing") {
      // Adam (Protocol 1): pass "I'm typing" to the other person. Only a hint, so it is not saved or acked.
      if (!socket.data.name) return;
      const recipient = database.resolveUsername(m.to);
      const target = recipient && users[recipient];
      if (target) target.emit("message", { type: "typing", from: socket.data.name, to: recipient });
    }
    else if (m.type === "react" || m.type === "game") {
      // Adam (Protocol 1): emoji reactions and mini-game moves go straight to the other person. Live only, not saved.
      if (!socket.data.name) return;
      const recipient = database.resolveUsername(m.to);
      const target = recipient && users[recipient];
      if (target) target.emit("message", { ...m, from: socket.data.name, to: recipient });
    }
    else if (m.type === "edit") {
      // Adam (Protocol 1): "I changed the text of my message id". Saved first, then passed on.
      // editMessage only changes a row if this user really sent that message.
      if (!socket.data.name || typeof m.id !== "string" || typeof m.text !== "string" || !m.text.trim()
          || m.text.startsWith("data:")) return;
      if (!database.editMessage(m.id, socket.data.name, m.text)) return;
      const recipient = database.resolveUsername(m.to);
      const target = recipient && users[recipient];
      if (target) target.emit("message", { type: "edit", id: m.id, from: socket.data.name, to: recipient, text: m.text });
    }
    else if (m.type === "seen") {
      if (!socket.data.name || typeof m.id !== "string") return;
      const senderName = database.markMessageSeen(m.id, socket.data.name);
      const sender = senderName && users[senderName];
      if (sender) sender.emit("message", { type: "seen", id: m.id, from: socket.data.name });
    }
  });
  socket.on("disconnect", () => {
    if (socket.data.name && users[socket.data.name] === socket) delete users[socket.data.name];
  });
});

server.listen(3000, () => console.log("Komyo server running on port 3000"));
