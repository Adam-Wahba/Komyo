const http = require("http");
const fs = require("fs");
const path = require("path");
const { Server } = require("socket.io");
const database = require("./database");

// Part 1: HTTP. Any phone that opens the address gets the chat page
const server = http.createServer((req, res) => {
  const file = path.join(__dirname, "..", "client", "index.html");
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(500); res.end("cannot read index.html"); return; }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(data);
  });
});

// Part 2: Socket.IO. The always-open line to each phone
const io = new Server(server);
const users = {};    // name -> that phone's connection
const pending = {};  // message id -> who sent it (to pass B's ack back)

io.on("connection", (socket) => {
  socket.on("message", (m) => {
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
    }
    else if (m.type === "msg") {
      for (const f of ["id", "from", "to", "text", "time"]) {
        if (!m[f]) { socket.emit("message", { type: "error", reason: "missing field: " + f }); return; }
      }
      socket.emit("message", { type: "ack", id: m.id, from: "server" });
      pending[m.id] = m.from;
      const target = users[m.to];
      if (target) target.emit("message", m);
    }
    else if (m.type === "ack") {
      const sender = users[pending[m.id]];
      if (sender) sender.emit("message", m);
    }
  });
  socket.on("disconnect", () => { delete users[socket.data.name]; });
});

server.listen(3000, () => console.log("Komyo server running on port 3000"));
