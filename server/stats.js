// Live server metrics (Haya)
//
// The server counts every frame and every byte, separately for each protocol:
//   - WebSocket (Protocol 1): every Socket.IO frame in and out
//   - HTTP polling (Protocol 2): every HTTP request and answer, headers included
// GET /stats gives the numbers as JSON; GET /stats.html is a page that shows them live.

const fs = require("node:fs");
const path = require("node:path");

const WINDOW = 5000;             // "per second" rates are averaged over the last 5 s
const startedAt = Date.now();

function emptyTotals() {
  return { framesIn: 0, framesOut: 0, chatMessages: 0, bytesIn: 0, bytesOut: 0, httpRequests: 0 };
}
const totals = { websocket: emptyTotals(), polling: emptyTotals() };
let recent = [];                 // what happened in the last 5 s: { time, protocol, kind, amount }

let io = null;                   // the Socket.IO server, to count open WebSockets
let countPollingSessions = () => 0;

// Remember one event for the "per second" rates.
function remember(protocol, kind, amount) {
  recent.push({ time: Date.now(), protocol: protocol, kind: kind, amount: amount });
}

// One JSON frame went "in" (phone -> server) or "out" (server -> phone).
function countFrame(protocol, direction, frame) {
  const total = totals[protocol];
  if (direction === "in") total.framesIn = total.framesIn + 1;
  else total.framesOut = total.framesOut + 1;
  remember(protocol, "frames", 1);
  // A chat message counts once, when the sender's phone hands it to the server.
  if (direction === "in" && frame && frame.type === "msg") {
    total.chatMessages = total.chatMessages + 1;
    remember(protocol, "chatMessages", 1);
  }
}

// Some bytes went over the network.
function countBytes(protocol, direction, bytes) {
  const total = totals[protocol];
  if (direction === "in") total.bytesIn = total.bytesIn + bytes;
  else total.bytesOut = total.bytesOut + bytes;
  remember(protocol, "bytes", bytes);
}

// Size of one Socket.IO frame on the WebSocket: Socket.IO writes it as the text
// 42["message",{...}] and the WebSocket adds a small header (2 bytes, or 4 for frames over
// 125 bytes). Frames from the phone carry 4 extra bytes (the WebSocket "mask").
function webSocketSize(event, frame, fromPhone) {
  const text = Buffer.byteLength("42" + JSON.stringify([event, frame]));
  const header = text < 126 ? 2 : 4;
  return text + header + (fromPhone ? 4 : 0);
}

// Called once from server.js.
function setup(socketServer, pollingSessionCount) {
  io = socketServer;
  if (pollingSessionCount) countPollingSessions = pollingSessionCount;
  // Watch every frame on every WebSocket, in both directions.
  io.on("connection", (socket) => {
    socket.onAny((event, frame) => {
      countFrame("websocket", "in", frame);
      countBytes("websocket", "in", webSocketSize(event, frame, true));
    });
    socket.onAnyOutgoing((event, frame) => {
      countFrame("websocket", "out", frame);
      countBytes("websocket", "out", webSocketSize(event, frame, false));
    });
  });
}

// Count one polling HTTP request and its answer, headers included. Headers are the
// hidden cost of polling: every request repeats them, even when there is nothing new.
function countHttp(req, res) {
  totals.polling.httpRequests = totals.polling.httpRequests + 1;
  remember("polling", "requests", 1);

  // The request: first line ("GET /poll/receive?... HTTP/1.1") + headers + body.
  let requestBytes = Buffer.byteLength(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n\r\n`);
  for (let i = 0; i < req.rawHeaders.length; i = i + 2) {
    requestBytes = requestBytes + Buffer.byteLength(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`);
  }
  countBytes("polling", "in", requestBytes);
  req.on("data", (chunk) => countBytes("polling", "in", chunk.length));

  // The answer, once it has been sent: Node's header text + the body (Content-Length).
  res.on("finish", () => {
    const headerBytes = Buffer.byteLength(res._header || "");
    const bodyBytes = Number(res.getHeader("Content-Length")) || 0;
    countBytes("polling", "out", headerBytes + bodyBytes);
  });
}

// All numbers right now.
function snapshot() {
  const now = Date.now();
  recent = recent.filter((event) => now - event.time <= WINDOW);   // forget older events
  const seconds = WINDOW / 1000;
  function rate(protocol, kind) {
    let sum = 0;
    for (const event of recent) if (event.protocol === protocol && event.kind === kind) sum = sum + event.amount;
    return Math.round((sum / seconds) * 10) / 10;
  }
  function rates(protocol) {
    return {
      framesPerSecond: rate(protocol, "frames"),
      chatMessagesPerSecond: rate(protocol, "chatMessages"),
      bytesPerSecond: rate(protocol, "bytes"),
      httpRequestsPerSecond: rate(protocol, "requests")
    };
  }
  const webSockets = io ? io.of("/").sockets.size : 0;
  const pollers = countPollingSessions();
  return {
    uptimeSeconds: Math.round((now - startedAt) / 1000),
    connections: { websocket: webSockets, polling: pollers, total: webSockets + pollers },
    lastFiveSeconds: { websocket: rates("websocket"), polling: rates("polling") },
    sinceStart: totals
  };
}

// Called by server.js for every HTTP request. Returns true if this file answered it.
function handleHttp(req, res) {
  if (req.url === "/stats") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(snapshot()));
    return true;
  }
  if (req.url === "/stats.html") {
    fs.readFile(path.join(__dirname, "..", "client", "stats.html"), (err, data) => {
      if (err) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(data);
    });
    return true;
  }
  return false;
}

module.exports = { setup, handleHttp, countFrame, countHttp };
