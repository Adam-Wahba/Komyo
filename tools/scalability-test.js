// Malak (scalability metric): how does message delay change as more clients are connected?
//
// For each client count N (default 1, 2, 3, 4) this script:
//   1. connects N test clients (users scale_1 ... scale_N) and creates a NEW group with exactly those N,
//      so every member is online and no earlier round's members add extra work,
//   2. lets client 1 send M group messages, one every --gap ms,
//   3. measures for every message:
//        - server ack RTT: client 1 sends -> server saves it -> "ack" from server comes back,
//        - fan-out delay:  client 1 sends -> the LAST of the other N-1 clients receives it.
//   4. prints average / median / 95th percentile for each N.
//
// All clients run on THIS laptop, so they share one clock and the one-way fan-out delay is exact.
// That is also the limit of this test: there is no Wi-Fi hop. The numbers from real phones
// (Network log -> "Avg RTT" / "Avg delivered") are the main result for the report; this script
// shows how the SERVER alone scales, and can go past 4 clients (e.g. --clients 1,5,10,25,50).
//
// Usage (server must already be running):
//   node tools/scalability-test.js
//   node tools/scalability-test.js --url http://192.168.1.5:3000 --clients 1,2,3,4 --messages 50 --gap 100
const { io } = require("socket.io-client");

function option(name, fallback) {
  const index = process.argv.indexOf("--" + name);
  return index === -1 ? fallback : process.argv[index + 1];
}

const URL = option("url", "http://localhost:3000");
const COUNTS = option("clients", "1,2,3,4").split(",").map(Number).filter((n) => n >= 1);
const MESSAGES = Number(option("messages", 30));
const GAP = Number(option("gap", 100));
const PASSWORD = "scale-test-password";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Connects one test client, registers it (ignored if it already exists) and logs in.
function connectClient(username) {
  return new Promise((resolve, reject) => {
    const socket = io(URL, { transports: ["websocket"], reconnection: false });
    const timer = setTimeout(() => reject(new Error(username + ": no login_ok after 5 s. Is the server running at " + URL + "?")), 5000);
    socket.username = username;
    socket.handlers = [];
    socket.on("message", (m) => {
      if (m.type === "registered" || (m.type === "error" && /already registered/.test(m.reason))) {
        socket.emit("message", { type: "login", from: username, password: PASSWORD });
      } else if (m.type === "login_ok") {
        clearTimeout(timer);
        resolve(socket);
      }
      // Like a real phone: ack every msg so the server marks it delivered (no offline backlog builds up).
      if (m.type === "msg") socket.emit("message", { type: "ack", id: m.id, from: username });
      for (const handler of socket.handlers) handler(m);
    });
    socket.on("connect", () => socket.emit("message", { type: "register", from: username, password: PASSWORD }));
    socket.on("connect_error", (error) => {
      clearTimeout(timer);
      reject(new Error(`cannot reach the server at ${URL} (${error.message}). Is it running? Right address and port?`));
    });
  });
}

// Waits for the next frame on this socket that matches test().
function nextFrame(socket, test, ms = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(socket.username + ": timed out waiting for a frame")), ms);
    const handler = (m) => {
      if (!test(m)) return;
      clearTimeout(timer);
      socket.handlers.splice(socket.handlers.indexOf(handler), 1);
      resolve(m);
    };
    socket.handlers.push(handler);
  });
}


function summary(values) {
  if (!values.length) return { avg: "–", median: "–", p95: "–" };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const avg = values.reduce((sum, v) => sum + v, 0) / values.length;
  return { avg: avg.toFixed(1), median: pick(0.5).toFixed(1), p95: pick(0.95).toFixed(1) };
}

async function round(n) {
  const clients = [];
  for (let i = 1; i <= n; i++) clients.push(await connectClient("scale_" + i));
  const sender = clients[0];
  const receivers = clients.slice(1);
  const runId = Date.now().toString(36);
  const group = `Scale ${n}-${runId}`;   // a fresh group per round (names may use letters, digits, space, -)
  // Every member gets a "group" frame when it is created; wait until all N have it (their sockets are now in the room).
  const allIn = clients.map((client) => nextFrame(client, (m) => m.type === "group" && m.name === group));
  sender.emit("message", { type: "group_create", name: group, members: receivers.map((r) => r.username) });
  await Promise.all(allIn);

  const ackRtts = [];
  const fanOut = [];
  const pending = new Map();   // id -> { sent, waitingFor: Set(usernames) }

  // performance.now() is a precise clock (fractions of a ms). Every client is in this one process, so it's shared.
  const now = () => performance.now();
  sender.handlers.push((m) => {
    if (m.type === "ack" && m.from === "server" && pending.has(m.id) && pending.get(m.id).ack === null) {
      pending.get(m.id).ack = now() - pending.get(m.id).sent;
      ackRtts.push(pending.get(m.id).ack);
    }
  });
  for (const receiver of receivers) {
    receiver.handlers.push((m) => {
      const entry = m.type === "msg" && pending.get(m.id);
      if (!entry || !entry.waitingFor.delete(receiver.username)) return;
      if (entry.waitingFor.size === 0) fanOut.push(now() - entry.sent);   // the last member just got it
    });
  }

  for (let k = 1; k <= MESSAGES; k++) {
    const id = `scale_1-${runId}-${n}-${k}`;
    pending.set(id, { sent: now(), ack: null, waitingFor: new Set(receivers.map((r) => r.username)) });
    sender.emit("message", { type: "msg", id, from: "scale_1", to: "group:" + group, text: "scale test " + k, time: Date.now() });
    await wait(GAP);
  }
  await wait(1000);   // stragglers

  const lost = [...pending.values()].filter((entry) => entry.ack === null || entry.waitingFor.size > 0).length;
  for (const client of clients) client.disconnect();
  await wait(300);
  return { n, ack: summary(ackRtts), fan: summary(fanOut), lost };
}

(async () => {
  console.log(`Scalability test against ${URL}: ${MESSAGES} group messages per round, one every ${GAP} ms\n`);
  console.log("clients | server ack RTT ms (avg / median / p95) | fan-out to last member ms (avg / median / p95) | incomplete");
  console.log("--------|----------------------------------------|-----------------------------------------------|-----------");
  for (const n of COUNTS) {
    const r = await round(n);
    const fan = n === 1 ? "no other members" : `${r.fan.avg} / ${r.fan.median} / ${r.fan.p95}`;
    console.log(`${String(n).padStart(7)} | ${`${r.ack.avg} / ${r.ack.median} / ${r.ack.p95}`.padEnd(38)} | ${fan.padEnd(45)} | ${r.lost}`);
  }
  process.exit(0);
})().catch((error) => {
  console.error("Test failed:", error.message);
  process.exit(1);
});
