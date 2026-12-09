// Log in animation (Adam, decoration only): the login frame wrapped in App/TCP/IP/Wi-Fi layers.

// ---------- Log in animation (laptops only, decoration) ----------
// While the login frame is on its way, your login card tilts back and becomes the top layer, and the
// 4 layers slide in under it (encapsulation): Application (our JSON) -> Transport (TCP) -> Network (IP) -> Link.
// The packet then flies into the laptop server; its screen ticks only after the real login_ok arrives.
const authCard = document.getElementById("authCard");
const packet = { playing: false, timers: [], flight: null, flown: false, waiting: null };
const PK_SCALE = 0.5;                    // the layers are drawn at the card's real size, then shrunk to half
const PK_OPEN = [260, 200, 136, 72, 0];  // height of each slab (0 = your card) while the layers are added
const PK_SHUT = [120, 90, 60, 30, 0];    // the same slabs pressed together into one packet
const PK_STEP = 280;                     // ms between two layers

function packetWanted() {
  return matchMedia("(min-width: 761px)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function pillWanted() {
  return !matchMedia("(min-width: 761px)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// Phones: the same idea, flat. The Log in button fills with JSON, TCP, IP and Wi-Fi, then slides up and away.
function startPill() {
  resetPacket();
  packet.playing = true;
  packet.phone = true;
  const pill = document.getElementById("pkPill");
  const parts = pill.querySelectorAll("span");
  pill.classList.add("on");
  authView.classList.add("pilling");
  parts.forEach((part, i) => pkLater(40 + i * 230, () => part.classList.add("on")));
  pkLater(40 + 4 * 230 + 250, () => pill.classList.add("gone"));
  pkLater(40 + 4 * 230 + 550, () => {
    packet.flown = true;
    if (packet.waiting) packetArrived();
  });
}
function pkSlab(n) { return authView.querySelector('.pk-slab[data-layer="' + n + '"]'); }
function pkLabel(n) { return authView.querySelector('.pk-label[data-layer="' + n + '"]'); }
function pkLater(ms, fn) { packet.timers.push(setTimeout(fn, ms)); }
function moveSlab(n, z) {
  pkSlab(n).style.transform = "translateZ(" + z + "px)";
  pkSlab(n).style.opacity = 1;
}
// The card's transform: flat (where it is now) or lying exactly where the top slab will be.
function cardTilt(lying) {
  if (!lying) return "rotateX(0deg) rotateZ(0deg) scale3d(1, 1, 1) translateZ(0px)";
  return "rotateX(58deg) rotateZ(-40deg) scale3d(" + PK_SCALE + ", " + PK_SCALE + ", " + PK_SCALE + ") translateZ(" + (PK_OPEN[0] + 12) + "px)";
}

function startPacket() {
  if (packet.playing) return;
  if (pillWanted()) { startPill(); return; }
  if (!packetWanted()) return;
  resetPacket();
  packet.playing = true;
  // Real values: this page's own server address and port.
  const host = location.hostname;
  const sameLaptop = host === "localhost" || host === "127.0.0.1";
  document.getElementById("pkPort").textContent = "TCP, port " + (location.port || "80");
  document.getElementById("pkIp").textContent = "IP " + host;
  document.getElementById("pkLink").textContent = sameLaptop ? "loopback (same laptop)" : "Wi-Fi frame";
  const frame = '{ "type": "login",\n  "from": "' + credentials.username + '",\n  "password": "••••" }';
  authView.querySelectorAll(".pk-json").forEach((p) => { p.textContent = frame; });

  // Put the stack exactly behind the card, at the card's size.
  const view = authView.getBoundingClientRect();
  const card = authCard.getBoundingClientRect();
  const centerX = card.left + card.width / 2 - view.left;
  const centerY = card.top + card.height / 2 - view.top;
  const box = document.getElementById("packet");
  box.style.setProperty("--pk-w", authCard.offsetWidth + "px");
  box.style.setProperty("--pk-h", authCard.offsetHeight + "px");
  box.style.setProperty("--pk-scale", PK_SCALE);
  const wrap = document.getElementById("pkWrap");
  wrap.style.left = centerX + "px";
  wrap.style.top = centerY + "px";
  // The laptop sits to the right of the card, with its name under it.
  const laptopX = Math.min(view.width - 120, centerX + 360);
  const laptop = document.getElementById("pkLaptop");
  laptop.style.left = laptopX + "px";
  laptop.style.top = (centerY - 20) + "px";
  const caption = document.getElementById("pkCaption");
  caption.style.left = laptopX + "px";
  caption.style.top = (centerY + 70) + "px";

  authView.classList.add("sending");
  authCard.style.transition = "transform 700ms cubic-bezier(.2, .8, .2, 1)";
  authCard.style.transform = cardTilt(false);
  pkLater(30, () => {
    authCard.classList.add("lie");
    authCard.style.transform = cardTilt(true);
    document.getElementById("pkGround").style.opacity = 1;
  });
  // When the card has landed, swap it for the white top slab (same place, same size) so it gets a thickness.
  pkLater(750, () => {
    pkSlab(0).style.transition = "none";
    moveSlab(0, PK_OPEN[0]);
    authCard.style.opacity = 0;
  });
  for (let n = 1; n <= 4; n++) {
    pkLater(750 + n * PK_STEP, () => { moveSlab(n, PK_OPEN[n]); pkLabel(n).classList.add("on"); });
  }
  const built = 750 + 4 * PK_STEP;
  pkLater(built, () => {
    document.getElementById("pkLaptop").classList.add("on");
    caption.classList.add("on");
  });
  pkLater(built + 800, () => {
    for (let n = 1; n <= 4; n++) pkLabel(n).classList.remove("on");
    pkSlab(0).style.transition = "";
    for (let n = 0; n <= 4; n++) moveSlab(n, PK_SHUT[n]);
  });
  pkLater(built + 1350, flyPacket);
  requestAnimationFrame(drawPacketLines);
}

function flyPacket() {
  document.getElementById("pkGround").style.opacity = 0;
  const wrap = document.getElementById("pkWrap");
  const from = wrap.getBoundingClientRect();   // the wrap is 0x0, so this is the packet's centre
  const to = document.getElementById("pkScreen").getBoundingClientRect();
  const dx = to.left + to.width / 2 - from.left;
  const dy = to.top + to.height / 2 - from.top;
  packet.flight = wrap.animate([
    { translate: "0 0", scale: 1, opacity: 1 },
    { translate: dx * 0.45 + "px " + (dy * 0.9 - 60) + "px", scale: 0.6, opacity: 1, offset: 0.55 },
    { translate: dx + "px " + dy + "px", scale: 0.08, opacity: 0 }
  ], { duration: 850, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" });
  // A timer, not the animation's own "finish" event: that event never fires while the tab is in the background.
  pkLater(870, () => {
    packet.flown = true;
    if (packet.waiting) packetArrived();
  });
}

// login_ok came back: the laptop screen ticks, then the chats open.
function packetArrived() {
  document.getElementById("pkLaptop").classList.add("acked");
  document.getElementById("pkCaption").classList.add("acked");
  pkLater(packet.phone ? 0 : 600, skipPacket);
}

// Run showChats now, or after the animation if it is still playing.
function whenPacketDone(showChats) {
  if (!packet.playing) { showChats(); return; }
  packet.waiting = showChats;
  if (packet.flown) packetArrived();
}

// Stop the animation; if login_ok already came, open the chats straight away.
function skipPacket() {
  const showChats = packet.waiting;
  resetPacket();
  if (showChats) showChats();
}

// Back to the normal page: the card stands up again (e.g. after a wrong password).
function resetPacket() {
  packet.timers.forEach(clearTimeout);
  packet.timers = [];
  packet.playing = false;
  packet.flown = false;
  packet.waiting = null;
  if (packet.flight) packet.flight.cancel();
  packet.flight = null;
  authView.classList.remove("sending");
  authCard.classList.remove("lie");
  authCard.style.opacity = "";
  authCard.style.transform = "";
  authView.querySelectorAll(".pk-slab").forEach((slab) => { slab.style.transform = ""; slab.style.opacity = ""; slab.style.transition = ""; });
  authView.querySelectorAll(".pk-label").forEach((label) => label.classList.remove("on"));
  document.getElementById("pkLaptop").classList.remove("on", "acked");
  document.getElementById("pkCaption").classList.remove("on", "acked");
  document.getElementById("pkGround").style.opacity = "";
  packet.phone = false;
  const pill = document.getElementById("pkPill");
  pill.classList.remove("on", "gone");
  authView.classList.remove("pilling");
  pill.querySelectorAll("span").forEach((part) => part.classList.remove("on"));
  document.getElementById("pkLines").innerHTML = "";
}

// Every frame: put each label level with its slab, left of the stack, and draw a line to it.
function drawPacketLines() {
  if (!packet.playing) return;
  const view = authView.getBoundingClientRect();
  let left = view.width;
  const points = [];
  for (let n = 1; n <= 4; n++) {
    const top = pkSlab(n).querySelector(".top").getBoundingClientRect();
    left = Math.min(left, top.left - view.left);
    points.push({ x: top.left - view.left + 18, y: top.top + top.height / 2 - view.top });
  }
  let svg = "";
  points.forEach((point, i) => {
    const label = pkLabel(i + 1);
    const labelX = Math.max(16, left - 32 - label.offsetWidth);
    label.style.transform = "translate(" + labelX + "px, " + (point.y - 15) + "px)";
    if (label.classList.contains("on")) {
      svg += '<path d="M' + point.x + " " + point.y + " L" + (labelX + label.offsetWidth) + " " + point.y + '" stroke="#9fb3b0" fill="none"/>' +
             '<circle cx="' + point.x + '" cy="' + point.y + '" r="3" style="fill: var(--ink)"/>';
    }
  });
  document.getElementById("pkLines").innerHTML = svg;
  requestAnimationFrame(drawPacketLines);
}

authView.addEventListener("click", () => { if (packet.playing) skipPacket(); });
