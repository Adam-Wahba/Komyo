// Protocol 1, sending side (Adam): send() for every frame, the network log + packet-loss
// simulator, the packet lane, and sendMsg(): wait 3 s for the server's ack, resend the same id, max 5 tries.

// ---------- Network log + packet-loss simulator ----------
// Every frame we send goes through send(), and every frame we get is logged on arrival,
// so the log panel shows the whole protocol live, like a tiny Wireshark.
const logLines = [];
// delivered: ms from sending until the receiver acked (in a group: until EVERY member acked). Malak's scalability metric.
const netStats = { sent: 0, resent: 0, lost: 0, rtts: [], delivered: [] };
let lossPercent = 0;             // 0-50, set by the slider in the log panel

// Only the frames our reliability code protects can be "lost": msg, ack and tic-tac-toe moves.
function canBeLost(frame) {
  return frame.type === "msg" || frame.type === "ack"
    || (frame.type === "game" && (frame.action === "move" || frame.action === "move-ack"));
}

function pretendLost(frame) {
  return canBeLost(frame) && Math.random() * 100 < lossPercent;
}

function send(frame) {
  if (pretendLost(frame)) { logFrame("out", frame, true); return; }
  logFrame("out", frame, false);
  socket.emit("message", frame);
}

function logFrame(direction, frame, lost) {
  if (lost) netStats.lost = netStats.lost + 1;
  const shown = Object.assign({}, frame);
  delete shown.type;                     // the type has its own column
  if (shown.password) shown.password = "•••";
  if (frame.type === "history") shown.messages = "[" + (frame.messages || []).length + " saved messages]";
  if (isPhoto(shown.text)) shown.text = "[photo, " + Math.round(shown.text.length / 1024) + " KB]";
  const label = frame.type === "game" ? "game:" + frame.action : frame.type;
  logLines.push({ time: Date.now(), direction: direction, type: label, error: frame.type === "error", text: JSON.stringify(shown), lost: lost });
  if (logLines.length > 200) logLines.shift();
  if (!document.getElementById("logPanel").hidden) renderLog();
  flyFrame(direction, frame, lost);
}

// ---------- Packet flight (in the Network log) ----------
// Shows each frame as a packet: out = you -> server, in = server -> you. Only while the log is open.
const flownIds = new Set();   // msg ids we already sent once, so a second send is labelled "resend"

function flyFrame(direction, frame, lost) {
  const lane = document.getElementById("flight");
  if (document.getElementById("logPanel").hidden || lane.hidden) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  let label = frame.type === "game" ? "game" : frame.type;
  if (frame.type === "msg" && direction === "out") {
    if (flownIds.has(frame.id)) label = "msg resend";
    flownIds.add(frame.id);
  }
  const dot = document.createElement("span");
  dot.className = "packet-dot" + (frame.type === "ack" ? " ack" : (frame.type === "msg" ? "" : " other")) + (lost ? " lost" : "");
  dot.textContent = lost ? label + " ✕" : label;
  lane.append(dot);
  const distance = lane.clientWidth - 56 - 64 - dot.offsetWidth;   // from the "You" end to the "Server" end
  const from = direction === "out" ? 0 : distance;
  const to = direction === "out" ? distance : 0;
  const frames = lost
    ? [{ transform: "translateX(" + from + "px)", opacity: 1 },
       { transform: "translateX(" + (from + (to - from) * 0.5) + "px)", opacity: 1, offset: 0.6 },
       { transform: "translateX(" + (from + (to - from) * 0.55) + "px) scale(0.6)", opacity: 0 }]
    : [{ transform: "translateX(" + from + "px)" }, { transform: "translateX(" + to + "px)" }];
  dot.animate(frames, { duration: 900, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
  setTimeout(() => dot.remove(), 1000);   // a timer, so it is removed even if the tab was in the background
}

function sendMsg(message) {
  let entry = waitingForAck[message.id];
  if (!entry) {
    entry = { message: message, tries: 0, timer: null, errorShown: false, firstSent: Date.now() };
    waitingForAck[message.id] = entry;
    messageStatus[message.id] = "sending";
  }
  entry.tries = entry.tries + 1;
  if (entry.tries === 1) netStats.sent = netStats.sent + 1;
  else netStats.resent = netStats.resent + 1;
  send(message);
  entry.timer = setTimeout(function () {
    if (entry.tries < MAX_TRIES) {
      sendMsg(message);
    } else {
      delete waitingForAck[message.id];
      messageStatus[message.id] = "not sent";
      renderMessages();
    }
  }, ACK_TIMEOUT);
}
