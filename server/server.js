const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Server } = require("socket.io");
const database = require("./database");
const polling = require("./polling"); // Haya: Protocol 2 (HTTP polling)
const stats = require("./stats");     // Haya: live server metrics

// Malak (connections): the port can be changed with PORT=4000 node server/server.js
const PORT = Number(process.env.PORT) || 3000;

// Part 1: HTTP. Any phone that opens the address gets the chat page
const server = http.createServer((req, res) => {
  if (polling.handleHttp(req, res)) return; // Haya: /poll/... routes
  if (stats.handleHttp(req, res)) return;   // Haya: /stats and /stats.html
  if (req.url === "/logo.png") {
    const logo = path.join(__dirname, "..", "client", "logo.png");
    fs.readFile(logo, (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
      res.end(data);
    });
    return;
  }
  // Malak (group chat): the phone-side group code (client/groups.js), loaded by index.html.
  if (req.url === "/groups.js") {
    fs.readFile(path.join(__dirname, "..", "client", "groups.js"), (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(data);
    });
    return;
  }
  // Adam: the page's style sheet and script files (client/style.css, client/js/*.js).
  // The pattern only allows those names, so a request can never read any other file.
  if (/^\/(style\.css|js\/[a-z0-9-]+\.js)$/.test(req.url)) {
    const type = req.url.endsWith(".css") ? "text/css" : "text/javascript";
    fs.readFile(path.join(__dirname, "..", "client", req.url), (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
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
// Malak (connections): heartbeat. The server pings every phone every 10 s; a phone that doesn't answer
// within 5 s is treated as gone. If a phone walks out of Wi-Fi range it can't send a TCP FIN, so without
// this ping the server would only notice after ~45 s (Socket.IO's default 25 s + 20 s).
const io = new Server(server, { maxHttpBufferSize: 2e6, pingInterval: 10000, pingTimeout: 5000 });
const users = Object.create(null); // name -> that phone's connection

// ---------- Malak (connections): small helpers ----------
// Every logged-in socket is in the "online" room, so joined/left go only to people who are logged in.
const ONLINE_ROOM = "online";
// A group's Socket.IO room is named exactly like the "to" field of its messages: "group:<name>".
const roomOf = (groupName) => "group:" + groupName;

function clock() {
  return new Date().toLocaleTimeString("en-GB");
}

// "::ffff:192.168.1.7" (IPv4 written as IPv6) -> "192.168.1.7"
function phoneAddress(socket) {
  return String(socket.handshake.address || "?").replace(/^::ffff:/, "");
}

function onlineCount() {
  return Object.keys(users).length;
}

// The laptop's IPv4 addresses on its network cards (Wi-Fi, Ethernet, hotspot). Phones use one of these.
function lanAddresses() {
  const found = [];
  for (const [card, addresses] of Object.entries(os.networkInterfaces())) {
    for (const address of addresses || []) {
      if (address.family === "IPv4" && !address.internal) found.push({ card, ip: address.address });
    }
  }
  return found;
}

// ---------- Malak (group chat): create / join / send ----------
// Sends the group's current member list to every member who is online, and puts their sockets in its room.
function announceGroup(groupName, members, by) {
  for (const member of members) {
    const memberSocket = users[member];
    if (!memberSocket) continue;
    memberSocket.join(roomOf(groupName));
    memberSocket.emit("message", { type: "group", name: groupName, members, by });
  }
}

function handleGroupCreate(socket, m) {
  const me = socket.data.name;
  if (!Array.isArray(m.members) || m.members.length > 50) {
    socket.emit("message", { type: "error", reason: "Invalid member list." });
    return;
  }
  // Every member must be a registered username; use the stored spelling ("adam" -> "Adam").
  const members = [];
  for (const name of m.members) {
    const username = database.resolveUsername(name);
    if (!username) {
      socket.emit("message", { type: "error", reason: "No user called \"" + name + "\"." });
      return;
    }
    members.push(username);
  }
  const result = database.createGroup(m.name, me, members);
  if (!result.ok) {
    socket.emit("message", { type: "error", reason: result.reason });
    return;
  }
  console.log(`[${clock()}] # ${me} created group "${result.name}" with ${result.members.join(", ")}`);
  announceGroup(result.name, result.members, me);
}

function handleGroupJoin(socket, m) {
  const me = socket.data.name;
  const result = database.joinGroup(m.name, me);
  if (!result.ok) {
    socket.emit("message", { type: "error", reason: result.reason });
    return;
  }
  console.log(`[${clock()}] # ${me} joined group "${result.name}"`);
  announceGroup(result.name, result.members, me);
  // The new member gets the messages the group already had, in the same "history" frame as at login.
  socket.emit("message", { type: "history", messages: database.groupMessages(result.name) });
}

// A msg whose "to" is "group:<name>". Same rules as a private message: save first, ack the sender,
// a resend (same id) is acked but never saved or forwarded twice, then forward to every member in the room.
function handleGroupMsg(socket, m) {
  const me = socket.data.name;
  const groupName = database.resolveGroup(m.to.slice("group:".length));
  if (!groupName || !database.isGroupMember(groupName, me)) {
    socket.emit("message", { type: "error", reason: "You are not in that group." });
    return;
  }
  const message = { ...m, from: me, to: roomOf(groupName) };
  let saved;
  try {
    saved = database.saveGroupMessage(message, groupName);
  } catch (error) {
    console.error("Could not save group message:", error);
    socket.emit("message", { type: "error", reason: "Message could not be saved." });
    return;
  }
  socket.emit("message", { type: "ack", id: m.id, from: "server" });
  if (!saved) return;
  // toRoom(room, socket) = everyone in the room EXCEPT the sender, on both protocols. Offline members get it at their next login.
  polling.toRoom(roomOf(groupName), socket).emit("message", message); // Haya: polling members too
}

// ---------- One phone's connection ----------
// Haya: a named function, so a WebSocket (Protocol 1) and a polling client (Protocol 2) get the same setup.
function onConnection(socket) {
  console.log(`[${clock()}] + phone connected from ${phoneAddress(socket)} (socket ${socket.id})`);

  socket.on("message", (m) => {
    // Malak (connections): one bad frame or a database error must never crash the server,
    // or every other phone would be cut off too. Catch it, log it, tell only this phone.
    try {
      handleFrame(socket, m);
    } catch (error) {
      console.error(`[${clock()}] ! error while handling a "${m && m.type}" frame from ${socket.data.name || socket.id}:`, error);
      socket.emit("message", { type: "error", reason: "The server could not handle that message." });
    }
  });

  socket.on("disconnect", (reason) => {
    const name = socket.data.name;
    // Only the user's CURRENT socket counts. If they logged in again from another tab,
    // the old socket closing must not mark them offline.
    if (name && users[name] === socket) {
      delete users[name];
      polling.toRoom(ONLINE_ROOM).emit("message", { type: "left", user: name }); // Haya: polling users too
    }
    // reason: "transport close" (page closed), "ping timeout" (Wi-Fi lost), "server namespace disconnect" (replaced)...
    console.log(`[${clock()}] - ${name || "phone"} disconnected (${reason}). ${onlineCount()} online`);
  });
}
io.on("connection", onConnection);
polling.setup(onConnection, io);        // Haya: polling clients go through the same rules
stats.setup(io, polling.sessionCount);  // Haya: count traffic of both protocols for the stats page

function handleFrame(socket, m) {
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

    // Malak (connections): this socket was logged in as someone else before; that user is now offline.
    const oldName = socket.data.name;
    if (oldName && oldName !== username && users[oldName] === socket) {
      delete users[oldName];
      socket.leave(ONLINE_ROOM);
      polling.toRoom(ONLINE_ROOM).emit("message", { type: "left", user: oldName }); // Haya: polling users too
    }

    // Replace an older connection for the same account so one username has one active socket.
    // Malak (connections): point the name at the NEW socket first. disconnect() fires the old socket's
    // "disconnect" handler right away, and that handler only sends "left" if the name still points at it.
    const previousSocket = users[username];
    const alreadyOnline = Boolean(previousSocket);
    users[username] = socket;
    socket.data.name = username;
    if (previousSocket && previousSocket !== socket) previousSocket.disconnect(true);

    // Malak (connections): tell everyone else this user came online (not if they only switched device).
    if (!alreadyOnline) polling.toRoom(ONLINE_ROOM, socket).emit("message", { type: "joined", user: username }); // Haya: polling users too
    socket.join(ONLINE_ROOM);
    console.log(`[${clock()}] > ${username} logged in from ${phoneAddress(socket)}. ${onlineCount()} online: ${Object.keys(users).join(", ")}`);

    socket.emit("message", { type: "login_ok", to: username, online: Object.keys(users) });

    // Malak (group chat): put this socket in the room of every group the user is in, and send the list.
    const groups = database.groupsFor(username);
    for (const group of groups) socket.join(roomOf(group.name));
    socket.emit("message", { type: "groups", groups });

    socket.emit("message", { type: "history", messages: [...database.history(username), ...database.groupHistory(username)] });
    // Unacknowledged messages stay pending in SQLite until the recipient confirms them.
    for (const missedMessage of database.undelivered(username)) {
      socket.emit("message", { type: "msg", ...missedMessage });
    }
    // Malak (group chat): group messages that arrived while this user was offline.
    for (const missedMessage of database.undeliveredGroup(username)) {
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
    if (typeof m.id !== "string" || m.from !== socket.data.name || typeof m.to !== "string"
        || typeof m.text !== "string" || !Number.isFinite(m.time)) {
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
    // Malak (group chat): "to": "group:<name>" goes to every member instead of one person.
    if (m.to.startsWith("group:")) {
      handleGroupMsg(socket, m);
      return;
    }
    const recipient = database.resolveUsername(m.to);
    if (!recipient) {
      socket.emit("message", { type: "error", reason: "Invalid sender, recipient, message, or time." });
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
    if (senderName) {
      const sender = users[senderName];
      if (sender) sender.emit("message", { type: "ack", id: m.id, from: socket.data.name });
      return;
    }
    // Malak (group chat): not a private message, so maybe a group one. The sender gets ✓✓
    // (an ack "from" the group) only once EVERY member has acked it.
    const groupAck = database.acknowledgeGroup(m.id, socket.data.name);
    if (groupAck && groupAck.everyone) {
      const sender = users[groupAck.sender];
      if (sender) sender.emit("message", { type: "ack", id: m.id, from: roomOf(groupAck.group) });
    }
  }
  else if (m.type === "group_create") {
    // Malak (group chat): { type: "group_create", name, members: [...] }
    if (!socket.data.name) return;
    handleGroupCreate(socket, m);
  }
  else if (m.type === "group_join") {
    // Malak (group chat): { type: "group_join", name }
    if (!socket.data.name) return;
    handleGroupJoin(socket, m);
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
    // Malak (group chat): a reaction on a group message goes to the other members of that group.
    if (m.type === "react" && typeof m.to === "string" && m.to.startsWith("group:")) {
      const groupName = database.resolveGroup(m.to.slice("group:".length));
      if (!groupName || !database.isGroupMember(groupName, socket.data.name)) return;
      polling.toRoom(roomOf(groupName), socket).emit("message", { ...m, from: socket.data.name, to: roomOf(groupName) }); // Haya: polling members too
      return;
    }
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
}

// Malak (connections): a clear message instead of a crash dump when the port is taken.
server.on("error", (error) => {
  if (error.code === "EADDRINUSE") console.error(`Port ${PORT} is already in use. Close the other server or run with PORT=<other port>.`);
  else console.error("Server error:", error);
  process.exit(1);
});

// "0.0.0.0" = accept connections on every network card, not only localhost, so phones on the Wi-Fi can reach it.
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Komyo server running on port ${PORT}`);
  console.log(`  On this laptop:  http://localhost:${PORT}`);
  const addresses = lanAddresses();
  if (!addresses.length) console.log("  No network card with an IPv4 address found. Connect the laptop to the Wi-Fi first.");
  for (const { card, ip } of addresses) console.log(`  On a phone (${card}):  http://${ip}:${PORT}`);
});
