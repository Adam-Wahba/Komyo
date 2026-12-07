// Protocol 2: HTTP polling (Haya)
//
// With WebSocket (Protocol 1) the server can push a frame to the phone at any time.
// With HTTP polling the server can only ANSWER a request, so the phone asks every second:
// "any new frames for me?"
//
// Routes (all answers are JSON):
//   POST /poll/connect                       -> { session }       open a polling "connection"
//   POST /poll/send?session=S   (body=frame) -> { ok: true }      phone -> server
//   GET  /poll/receive?session=S&since=N     -> { frames, last }  server -> phone
//   POST /poll/disconnect?session=S          -> { ok: true }      close it
//
// Both protocols carry exactly the same JSON frames (docs/MESSAGE_FORMAT.md).
// Each polling session is wrapped in a PollClient object that has the same functions as a
// Socket.IO socket (on, emit, disconnect, data), so server.js runs the SAME rules
// (login, msg, ack, seen, ...) for both protocols, and a WebSocket phone and a polling
// phone can chat with each other.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const stats = require("./stats");   // count polling traffic for the stats page

const POLL_TIMEOUT = 10000;      // no poll for 10 s = the phone is gone (like a closed socket)
const MAX_BODY = 64 * 1024;      // refuse request bodies bigger than 64 KB
const sessions = new Map();      // session id -> PollClient

// A polling phone, seen by the server as if it were a socket.
class PollClient {
  constructor(id) {
    this.id = id;
    this.data = {};              // server.js stores the username here (socket.data.name)
    this.handlers = {};          // event name -> list of functions server.js registered
    this.queue = [];             // frames waiting to be picked up: { seq, frame }
    this.nextSeq = 1;            // every queued frame gets the next number: 1, 2, 3, ...
    this.lastPoll = Date.now();
    this.connected = true;
  }

  // server.js calls socket.on("message", ...) and socket.on("disconnect", ...)
  on(event, handler) {
    if (!this.handlers[event]) this.handlers[event] = [];
    this.handlers[event].push(handler);
  }

  // server.js calls socket.emit("message", frame). We can't push over HTTP, so we queue
  // the frame with a sequence number until the phone's next poll picks it up.
  emit(event, frame) {
    if (!this.connected || event !== "message") return;
    this.queue.push({ seq: this.nextSeq, frame: frame });
    stats.countFrame("polling", "out", frame);
    this.nextSeq = this.nextSeq + 1;
  }

  // Run the handlers server.js registered for this event.
  fire(event, arg) {
    for (const handler of this.handlers[event] || []) handler(arg);
  }

  // Called when the phone leaves, times out, or the same user logs in somewhere else.
  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    sessions.delete(this.id);
    this.fire("disconnect");
  }
}

let onConnection = null;         // server.js's function that sets up every new connection

// Called once from server.js with the same function Socket.IO uses for new sockets.
function setup(connectionHandler) {
  onConnection = connectionHandler;
  // Every 2 s, drop phones that stopped polling (closed the page, lost Wi-Fi, ...).
  setInterval(() => {
    const now = Date.now();
    for (const client of sessions.values()) {
      if (now - client.lastPoll > POLL_TIMEOUT) client.disconnect();
    }
  }, 2000);
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(text)   // also lets the stats page count the bytes
  });
  res.end(text);
}

// How many phones are using polling right now (for the stats page).
function sessionCount() {
  return sessions.size;
}

// Read the request body (the JSON frame) and call done(frame), or answer 400 if it is bad.
function readJson(req, res, done) {
  let body = "";
  req.on("data", (chunk) => {
    body = body + chunk;
    if (body.length > MAX_BODY) { sendJson(res, 413, { error: "frame too big" }); req.destroy(); }
  });
  req.on("end", () => {
    if (res.writableEnded) return;
    let frame;
    try { frame = JSON.parse(body); }
    catch (error) { sendJson(res, 400, { error: "body must be JSON" }); return; }
    done(frame);
  });
}

// Called by server.js for every HTTP request. Returns true if this file answered it.
function handleHttp(req, res) {
  const url = new URL(req.url, "http://localhost");

  // The phone-side code for the protocol switch (client/polling.js).
  if (url.pathname === "/polling.js") {
    fs.readFile(path.join(__dirname, "..", "client", "polling.js"), (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(data);
    });
    return true;
  }

  if (!url.pathname.startsWith("/poll/")) return false;
  stats.countHttp(req, res);     // every polling request and answer, headers included

  // 1. Open a session. The id is long and random, so nobody can guess it and read your messages.
  if (url.pathname === "/poll/connect" && req.method === "POST") {
    const id = crypto.randomBytes(16).toString("hex");
    const client = new PollClient(id);
    sessions.set(id, client);
    onConnection(client);        // server.js registers its "message"/"disconnect" handlers
    sendJson(res, 200, { session: id });
    return true;
  }

  // Every other route needs a session that still exists.
  const client = sessions.get(url.searchParams.get("session"));
  if (!client) { sendJson(res, 404, { error: "unknown session" }); return true; }

  // 2. Phone -> server: one frame, handled exactly like a WebSocket "message".
  if (url.pathname === "/poll/send" && req.method === "POST") {
    readJson(req, res, (frame) => {
      stats.countFrame("polling", "in", frame);
      if (client.connected) client.fire("message", frame);
      sendJson(res, 200, { ok: true });
    });
    return true;
  }

  // 3. Server -> phone: "give me every frame after number `since`".
  //    The phone sends the number of the last frame it got. Everything up to it is
  //    deleted (the phone has it), everything after it is sent. So a frame is never
  //    repeated, and never skipped: if an answer is lost, the phone asks again with the
  //    same `since` and gets the same frames again.
  if (url.pathname === "/poll/receive" && req.method === "GET") {
    const since = Number(url.searchParams.get("since")) || 0;
    client.lastPoll = Date.now();
    client.queue = client.queue.filter((item) => item.seq > since);
    const last = client.queue.length ? client.queue[client.queue.length - 1].seq : since;
    sendJson(res, 200, { frames: client.queue, last: last });
    return true;
  }

  // 4. The phone switched back to WebSocket or logged out.
  if (url.pathname === "/poll/disconnect" && req.method === "POST") {
    client.disconnect();
    sendJson(res, 200, { ok: true });
    return true;
  }

  sendJson(res, 404, { error: "unknown route" });
  return true;
}

module.exports = { setup, handleHttp, sessionCount };
