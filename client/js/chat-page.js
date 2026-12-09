// Chat page controls (Adam): new chat, sending text and photos, swipe back on phones, dark mode,
// log out, and connecting Malak's group chat (client/groups.js).

// ---------- Chat page ----------
document.getElementById("addContactForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const name = document.getElementById("newContact").value.trim();
  if (!name || isGroup(name)) return;   // groups are opened from the list or the New group panel
  document.getElementById("newContact").value = "";
  openConversation(name);
});

document.getElementById("composer").addEventListener("submit", (event) => {
  event.preventDefault();
  const text = messageInput.value.trim();
  if (!text || !currentContact) return;
  if (editTarget) { saveEdit(text); messageInput.focus(); return; }
  sendNewMessage(text);
  messageInput.value = "";
  messageInput.focus();
});

// Builds a new msg (fresh id) and sends it. Used for typed text and for photos.
function sendNewMessage(text) {
  const key = `komyo-counter:${myName}:${deviceId}`;
  const counter = Number(localStorage.getItem(key) || 0) + 1;
  localStorage.setItem(key, counter);
  const message = { type: "msg", id: `${myName}-${deviceId}-${counter}`, from: myName, to: currentContact, text, time: Date.now() };
  if (replyTarget) message.replyTo = replyTarget.id;   // optional: the id of the message we're answering
  cancelReply();
  newLine = null;                // you've replied, so the "new messages" line has done its job
  sendMsg(message);               // first, so the status is "sending…" when the bubble is drawn
  acceptMessage(message, false);
  lastTypingSent = 0;
}

// ---------- Sending a photo ----------
// Phone photos are often 3-5 MB. We redraw them smaller on a canvas and save as JPEG,
// so one photo is about 100-300 KB. The server refuses frames over 2 MB.
const PHOTO_MAX_SIDE = 1280;     // longest side in pixels
const PHOTO_MAX_CHARS = 1500000; // about 1.1 MB of picture, safely under the 2 MB frame limit

photoButton.addEventListener("click", () => document.getElementById("photoInput").click());

document.getElementById("photoInput").addEventListener("change", (event) => {
  const file = event.target.files[0];
  event.target.value = "";       // so picking the same photo again still works
  if (!file || !currentContact) return;
  if (!file.type.startsWith("image/")) { showError("That file isn't a photo."); return; }
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(url);
    const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    let dataUrl = canvas.toDataURL("image/jpeg", 0.75);
    if (dataUrl.length > PHOTO_MAX_CHARS) dataUrl = canvas.toDataURL("image/jpeg", 0.5);
    if (dataUrl.length > PHOTO_MAX_CHARS) { showError("That photo is too big to send."); return; }
    sendNewMessage(dataUrl);
  };
  img.onerror = () => { URL.revokeObjectURL(url); showError("Couldn't open that photo."); };
  img.src = url;
});

const photoViewer = document.getElementById("photoViewer");
function openPhoto(src) {
  document.getElementById("photoViewerImg").src = src;
  photoViewer.hidden = false;
}
photoViewer.addEventListener("click", () => { photoViewer.hidden = true; });

document.getElementById("contactsButton").addEventListener("click", () => chatView.classList.add("show-contacts"));

// Phone: swipe the open chat to the right to go back to the list. The chat follows your finger;
// let go past a third of the screen (or flick) and it slides away, otherwise it slides back.
const conversationView = document.querySelector(".conversation");
const sidebarView = document.querySelector(".sidebar");
const swipe = { id: null, startX: 0, startY: 0, dx: 0, moving: false, lastX: 0, lastTime: 0, speed: 0 };

function onPhone() { return matchMedia("(max-width: 760px)").matches; }

conversationView.addEventListener("pointerdown", (event) => {
  if (!onPhone() || chatView.classList.contains("show-contacts") || event.button > 0) return;
  swipe.id = event.pointerId;
  swipe.startX = event.clientX;
  swipe.startY = event.clientY;
  swipe.dx = 0;
  swipe.moving = false;
  swipe.lastX = event.clientX;
  swipe.lastTime = event.timeStamp;
  swipe.speed = 0;
});

conversationView.addEventListener("pointermove", (event) => {
  if (event.pointerId !== swipe.id) return;
  const dx = event.clientX - swipe.startX;
  const dy = event.clientY - swipe.startY;
  if (!swipe.moving) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { swipe.id = null; return; }   // scrolling up/down: not a swipe
    if (dx < 10) return;                     // wait for a clear move to the right
    swipe.moving = true;
    try { conversationView.setPointerCapture(event.pointerId); } catch (error) { /* pointer already gone */ }
    conversationView.style.transition = "none";
    sidebarView.style.transition = "none";
    sidebarView.style.visibility = "visible";
  }
  // Speed of the finger (px per ms), for a quick flick.
  const time = event.timeStamp - swipe.lastTime;
  if (time > 0) swipe.speed = (event.clientX - swipe.lastX) / time;
  swipe.lastX = event.clientX;
  swipe.lastTime = event.timeStamp;
  swipe.dx = Math.max(0, dx);
  const progress = swipe.dx / conversationView.offsetWidth;
  conversationView.style.transform = "translateX(" + swipe.dx + "px)";
  sidebarView.style.transform = "translateX(" + (-25 + 25 * progress) + "%)";
});

function endSwipe(event) {
  if (event.pointerId !== swipe.id) return;
  swipe.id = null;
  if (!swipe.moving) return;
  swipe.moving = false;
  const goBack = swipe.dx > conversationView.offsetWidth / 3 || swipe.speed > 0.5;
  // Hand back to the CSS slide: it carries on from where the finger left it.
  conversationView.style.transition = "";
  sidebarView.style.transition = "";
  conversationView.style.transform = "";
  sidebarView.style.transform = "";
  sidebarView.style.visibility = "";
  if (goBack) chatView.classList.add("show-contacts");
  // A swipe that started on a message must not also count as a tap on it (that click comes right after).
  swipe.justEnded = true;
  setTimeout(() => { swipe.justEnded = false; }, 0);
}
conversationView.addEventListener("click", (event) => {
  if (swipe.justEnded) { event.stopPropagation(); event.preventDefault(); }
}, true);
conversationView.addEventListener("pointerup", endSwipe);
conversationView.addEventListener("pointercancel", endSwipe);
document.getElementById("errorClose").addEventListener("click", () => { errorBar.hidden = true; });

// Dark mode: saved on this phone, so it stays after a reload.
const themeButtons = document.querySelectorAll(".theme-toggle");   // one on the log in page, one above the chat list
function updateThemeButton() {
  const label = document.documentElement.dataset.theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  themeButtons.forEach((button) => { button.setAttribute("aria-label", label); button.title = label; });
  document.querySelector('meta[name="theme-color"]').content = document.documentElement.dataset.theme === "dark" ? "#0f1c22" : "#f4f6f5";
}
function switchTheme() {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("komyo-theme", next);
  updateThemeButton();
}
// A short cross-fade instead of a sudden flash (bright white at night hurts). Newer browsers fade one
// snapshot of the page (View Transition); older ones fade every colour for a moment instead.
function onThemeClick() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { switchTheme(); return; }
  if (document.startViewTransition) {
    document.startViewTransition(switchTheme).ready.catch(() => {});   // a quick second tap just skips the first fade
    return;
  }
  document.documentElement.classList.add("theme-fading");
  switchTheme();
  setTimeout(() => document.documentElement.classList.remove("theme-fading"), 350);
}
themeButtons.forEach((button) => button.addEventListener("click", onThemeClick));
updateThemeButton();

// Log out: forget everything on this page and reconnect as nobody.
// Disconnecting makes the server remove us from its online list.
document.getElementById("logoutButton").addEventListener("click", () => {
  for (const id in waitingForAck) clearTimeout(waitingForAck[id].timer);
  for (const name in typingTimers) clearTimeout(typingTimers[name]);
  newLine = null;
  closeGame();
  cancelReply();
  cancelEdit();
  for (const name in friendState) delete friendState[name];
  friendRequests.length = 0;
  peopleSearch.value = "";
  showTab("chats");
  komyoGreeted = false;                 // greet the next person who logs in
  komyoSayBox.classList.remove("show");
  selectedId = null;
  logPanel.hidden = true;
  document.getElementById("playButton").hidden = true;
  [waitingForAck, messageStatus, unread, typingTimers, lastSeenSent, rttInfo, reactions, scores].forEach((store) => {
    for (const key in store) delete store[key];
  });
  conversations.clear(); knownIds.clear(); contacts.clear(); onlineUsers.clear();
  groupChat.reset();   // Malak: forget groups, close the group panel
  credentials = null; myName = ""; currentContact = "";
  messageInput.disabled = true; sendButton.disabled = true; photoButton.disabled = true;
  photoViewer.hidden = true;
  document.getElementById("conversationName").textContent = "No chat open";
  document.getElementById("conversationSubtitle").textContent = "Pick someone on the left";
  document.getElementById("conversationSubtitle").className = "conv-status";
  document.getElementById("conversationAvatar").hidden = true;
  errorBar.hidden = true;
  chatView.hidden = true;
  chatView.classList.add("show-contacts");
  authView.hidden = false;
  document.getElementById("password").value = "";
  document.getElementById("confirm").value = "";
  setAuthMode("login");
  socket.disconnect();
  socket.connect();
});

// ---------- Malak (group chat): all group code is in client/groups.js ----------
// These are the only parts of this page it uses.
const groupChat = GroupChat.create({
  send: send,
  addContact: addContact,
  openConversation: openConversation,
  refreshHeader: updateHeaderStatus,
  makeAvatar: makeAvatar,
  myName: () => myName,
  currentChat: () => currentContact,
  people: () => [...new Set([...contacts, ...onlineUsers])],
  isOnline: (name) => onlineUsers.has(name),
});
