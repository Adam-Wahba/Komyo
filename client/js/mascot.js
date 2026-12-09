// Komyo, the mascot (Adam): decoration only, sends nothing over the network.

// ---------- Komyo, the mascot ----------
// Only on this page: he sends nothing over the network and saves nothing.
const komyo = document.getElementById("komyo");
const komyoImg = document.getElementById("komyoImg");
const komyoSayBox = document.getElementById("komyoSay");
const KOMYO_LINES = [
  "Why did the TCP packet go to therapy? Too many unresolved acknowledgements.",
  "I'd tell you a UDP joke, but you might not get it.",
  "I'd tell you a TCP joke, but I'd keep repeating it until you got it.",
  "What do you call a cat that's good at networking? A purr-to-purr connection.",
  "Why did the Wi-Fi break up with the router? There was no connection anymore.",
  "A ping walks into a bar. The bartender says: that took you 48 ms.",
  "There are 10 kinds of people: those who understand binary and those who don't.",
  "I'm not lazy. I'm in power-saving mode. 😴",
  "Meow. That's it. That's the message.",
  "Fun fact: ✓ means the server acked your message, just like TCP's ACK.",
  "Fun fact: no ack in 3 s? Your message is sent again with the same id, so it never shows up twice.",
  "Fun fact: photos are shrunk before sending, so they fit in one small frame.",
  "Tip: tap a message to react, reply or edit it.",
  "Tip: the 📎 button sends a photo.",
  "Tip: open Network log to watch every frame go in and out, like a tiny Wireshark.",
  "Tip: turn up packet loss in the Network log, then play tic-tac-toe. The moves still arrive!",
  "Psst... press Play and challenge someone to rock, paper, scissors. 🪨📄✂️",
  "Double-click me to see who's online. 👀"
];
const KOMYO_MOVES = ["hop", "wiggle", "spin"];
let komyoHideTimer = null;
let komyoClickTimer = null;   // waiting to see if a second click comes (double click)
let komyoLastLine = -1;
let komyoGreeted = false;

// Put him at the bottom of the chat list, or (phone, chat open) at the bottom of the messages,
// and leave that much empty space there so he never covers a chat or a message.
function placeKomyo() {
  if (chatView.hidden) return;
  const sidebar = document.querySelector(".sidebar");
  const inList = sidebar.offsetParent !== null;   // is the chat list on screen?
  komyo.classList.toggle("small", !inList);
  const list = peopleList.hidden ? contactList : peopleList;   // whichever tab is showing
  const area = inList ? list : messagesView;
  const box = area.getBoundingClientRect();
  komyo.style.left = (box.left + (inList ? 12 : 4)) + "px";
  komyo.style.bottom = (window.innerHeight - box.bottom + 4) + "px";
  contactList.style.paddingBottom = inList ? "112px" : "";
  peopleList.style.paddingBottom = inList ? "112px" : "";
  const space = inList ? "" : "68px";
  if (messagesView.style.paddingBottom !== space) {
    const atBottom = messagesView.scrollHeight - messagesView.scrollTop - messagesView.clientHeight < 80;
    messagesView.style.paddingBottom = space;
    if (atBottom) messagesView.scrollTop = messagesView.scrollHeight;   // keep the newest message in view
  }
}
window.addEventListener("resize", placeKomyo);
// Also move him whenever the chat list or the messages change size
// (opening a chat on a phone, the reply/edit bar appearing, the error bar...).
const komyoWatcher = new ResizeObserver(placeKomyo);
komyoWatcher.observe(contactList);
komyoWatcher.observe(messagesView);
komyoWatcher.observe(peopleList);

function komyoSay(text, move) {
  komyoSayBox.textContent = text;
  komyoSayBox.classList.add("show");
  clearTimeout(komyoHideTimer);
  komyoHideTimer = setTimeout(() => komyoSayBox.classList.remove("show"), 6000);
  komyoImg.classList.remove("hop", "wiggle", "spin");
  void komyoImg.offsetWidth;   // restart the animation even if it's the same move as last time
  komyoImg.classList.add(move);
}

function komyoRandom() {
  let line = Math.floor(Math.random() * KOMYO_LINES.length);
  if (line === komyoLastLine) line = (line + 1) % KOMYO_LINES.length;   // never the same line twice in a row
  komyoLastLine = line;
  komyoSay(KOMYO_LINES[line], KOMYO_MOVES[Math.floor(Math.random() * KOMYO_MOVES.length)]);
}

function komyoOnline() {
  const others = [...onlineUsers].filter((name) => name !== myName).sort();
  komyoSay(others.length ? "Online now: " + others.join(", ") + " 🟢" : "Nobody else is online right now. Just us! 🐾", "hop");
}

// A double click is two clicks close together, so wait a moment after the first one.
document.getElementById("komyoButton").addEventListener("click", () => {
  if (komyoClickTimer) {
    clearTimeout(komyoClickTimer);
    komyoClickTimer = null;
    komyoOnline();
  } else {
    komyoClickTimer = setTimeout(() => { komyoClickTimer = null; komyoRandom(); }, 280);
  }
});
komyoSayBox.addEventListener("click", () => komyoSayBox.classList.remove("show"));

// He says hi once, right after you log in.
function komyoGreet() {
  placeKomyo();
  if (komyoGreeted) return;
  komyoGreeted = true;
  setTimeout(() => komyoSay("Hi " + myName + "! 👋 Click me for fun stuff.", "hop"), 500);
}

document.getElementById("playButton").addEventListener("click", () => {
  if (game && game.stage !== "over") { renderGame(); return; }
  game = null;
  gameMenu = true;
  renderGame();
});
