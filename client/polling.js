// Protocol switch: WebSocket (Protocol 1) or HTTP polling (Protocol 2). (Haya)
//
// createTransport() returns an object with the same functions the chat page already uses
// on a Socket.IO socket: on(), emit(), connect(), disconnect(). Underneath it carries the
// frames over one of two protocols, and switchTo() changes protocol without logging out
// (the chat page logs in again by itself when "connect" fires).
// Both protocols carry exactly the same JSON frames (docs/MESSAGE_FORMAT.md).

const POLL_EVERY = 1000;         // ask the server for new frames every 1 s
const RETRY_EVERY = 2000;        // if the server can't be reached, try again every 2 s

function createTransport() {
  const handlers = {};           // event name -> list of functions the chat page registered
  let mode = localStorage.getItem("komyo-protocol") === "polling" ? "polling" : "websocket";
  let line = null;               // the connection currently in use

  function fire(event, arg) {
    for (const handler of handlers[event] || []) handler(arg);
  }

  function open() {
    line = mode === "polling" ? openPolling(fire) : openWebSocket(fire);
  }

  const transport = {
    on(event, handler) {
      if (!handlers[event]) handlers[event] = [];
      handlers[event].push(handler);
    },
    emit(event, frame) {
      if (line && event === "message") line.send(frame);
    },
    connect() {
      if (!line) open();
    },
    disconnect() {
      if (line) { line.close(); line = null; }
    },
    get mode() {
      return mode;
    },
    switchTo(newMode) {
      if (newMode === mode) return;
      mode = newMode;
      localStorage.setItem("komyo-protocol", mode);   // remembered after a reload
      transport.disconnect();
      transport.connect();
    }
  };

  // Start in the next tick, after the chat page has registered its handlers.
  setTimeout(() => transport.connect(), 0);
  return transport;
}

// ---------- Protocol 1: WebSocket (Socket.IO) ----------
function openWebSocket(fire) {
  // transports: ["websocket"] = a real WebSocket from the start. (By default Socket.IO
  // begins with its own HTTP long-polling and upgrades later, which would blur the comparison.)
  const socket = io({ transports: ["websocket"] });
  let closed = false;
  socket.on("connect", () => { if (!closed) fire("connect"); });
  socket.on("disconnect", () => { if (!closed) fire("disconnect"); });
  socket.on("message", (frame) => { if (!closed) fire("message", frame); });
  return {
    send(frame) { socket.emit("message", frame); },
    close() {
      closed = true;
      socket.disconnect();
      fire("disconnect");
    }
  };
}

// ---------- Protocol 2: HTTP polling ----------
function openPolling(fire) {
  let session = null;            // id the server gave us in /poll/connect
  let since = 0;                 // number of the last frame we received
  let online = false;
  let closed = false;
  let timer = null;

  async function connect() {
    try {
      const answer = await fetch("/poll/connect", { method: "POST" });
      const data = await answer.json();
      if (closed) { leave(data.session); return; }
      session = data.session;
      since = 0;
      online = true;
      fire("connect");           // the chat page now sends its login frame
      poll();
    } catch (error) {
      if (!closed) timer = setTimeout(connect, RETRY_EVERY);
    }
  }

  // Ask "any frames after number `since`?". The next poll starts 1 s after this answer
  // arrives (setTimeout, not setInterval), so slow answers never pile up.
  async function poll() {
    try {
      const answer = await fetch(`/poll/receive?session=${session}&since=${since}`, { cache: "no-store" });
      if (!answer.ok) throw new Error("session lost");   // e.g. the server restarted
      const data = await answer.json();
      if (closed) return;
      for (const item of data.frames) {
        if (item.seq > since) {  // never show the same frame twice
          since = item.seq;
          fire("message", item.frame);
        }
      }
      timer = setTimeout(poll, POLL_EVERY);
    } catch (error) {
      lost();
    }
  }

  // Server unreachable: tell the chat page (it shows "Reconnecting") and start over.
  function lost() {
    if (closed) return;
    if (online) { online = false; fire("disconnect"); }
    session = null;
    timer = setTimeout(connect, RETRY_EVERY);
  }

  function leave(id) {
    if (id) fetch(`/poll/disconnect?session=${id}`, { method: "POST", keepalive: true }).catch(() => {});
  }

  connect();
  return {
    // A frame lost here is not a problem: msg frames are resent by the chat page's
    // ack/retry code (Protocol 1 rules), exactly as over WebSocket.
    send(frame) {
      if (!session) return;
      fetch(`/poll/send?session=${session}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(frame)
      }).catch(() => {});
    },
    close() {
      closed = true;
      clearTimeout(timer);
      leave(session);
      if (online) { online = false; fire("disconnect"); }
    }
  };
}
