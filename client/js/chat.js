// The chat screens (Adam): helpers, chat list, message bubbles, ✓/✓✓/Seen, reactions, reply,
// edit, seen receipts, incoming messages and the typing indicator.

// ---------- Small helpers ----------
function setNotice(message, good = false) {
  authNotice.textContent = message;
  authNotice.classList.toggle("good", good);
}

// While logging in / registering, the button says what it's doing and can't be pressed twice.
function setBusy(busy) {
  authSubmit.disabled = busy;
  if (busy) authSubmit.textContent = authAction === "register" ? "Creating account…" : "Signing in…";
  else authSubmit.textContent = authAction === "register" ? "Create account" : "Log in";
}

// Show an error inside the chat instead of a popup; it hides itself after 6 s.
function showError(text) {
  document.getElementById("errorText").textContent = text;
  errorBar.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { errorBar.hidden = true; }, 6000);
}

function makeCat() {
  const cat = document.createElement("span");
  cat.className = "cat";
  cat.setAttribute("aria-hidden", "true");
  return cat;
}

function showPlaceholder(text) {
  const box = document.createElement("div");
  box.className = "placeholder";
  const words = document.createElement("div");
  words.textContent = text;
  box.append(makeCat(), words);
  messagesView.replaceChildren(box);
}

function conversationFor(name) {
  if (!conversations.has(name)) conversations.set(name, []);
  return conversations.get(name);
}

function lastMessage(name) {
  const list = conversationFor(name);
  return list[list.length - 1];
}

// Malak (group chat): a group chat is keyed "group:<name>". Both helpers live in client/groups.js.
const isGroup = GroupChat.isGroup;           // "group:Team" -> true
const displayName = GroupChat.displayName;   // "group:Team" -> "Team"

function addContact(name) {
  if (!name || name === myName) return;
  contacts.add(name);
  conversationFor(name);
  renderContacts();
}

function makeAvatar(name) {
  const avatar = document.createElement("span");
  avatar.className = "avatar" + (isGroup(name) ? " group" : (onlineUsers.has(name) ? " online" : ""));
  avatar.textContent = displayName(name).slice(0, 1).toUpperCase();
  return avatar;
}

// ---------- Contact list ----------
function renderContacts() {
  renderPeople();   // the People tab shows online dots too, so keep it in step
  // Total unread in the browser tab title, e.g. "(3) Komyo".
  let totalUnread = 0;
  for (const name in unread) totalUnread = totalUnread + unread[name];
  document.title = totalUnread ? "(" + totalUnread + ") Komyo" : "Komyo";
  contactList.replaceChildren();
  if (!contacts.size) {
    const empty = document.createElement("div");
    empty.className = "empty-list";
    empty.textContent = "No chats yet. Type a username above to start one.";
    contactList.append(empty);
    return;
  }
  // Newest conversation first.
  const names = [...contacts].sort((a, b) => {
    const timeA = lastMessage(a) ? lastMessage(a).time : 0;
    const timeB = lastMessage(b) ? lastMessage(b).time : 0;
    return timeB - timeA || a.localeCompare(b);
  });
  names.forEach((name) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "contact" + (name === currentContact ? " active" : "");
    const text = document.createElement("span");
    text.className = "contact-text";
    const label = document.createElement("span");
    label.className = "contact-name";
    label.textContent = displayName(name);
    const preview = document.createElement("span");
    preview.className = "preview";
    const last = lastMessage(name);
    if (typingTimers[name]) {
      preview.textContent = "typing…";
      preview.classList.add("typing");
    } else {
      // In a group the preview also says who wrote the last message: "Adam: hi".
      const who = !last ? "" : (last.from === myName ? "You: " : (isGroup(name) ? last.from + ": " : ""));
      preview.textContent = last ? who + shortText(last) : (isGroup(name) ? "New group" : "No messages yet");
    }
    text.append(label, preview);
    button.append(makeAvatar(name), text);
    if (unread[name]) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = unread[name];
      button.append(badge);
    }
    button.addEventListener("click", () => openConversation(name));
    contactList.append(button);
  });
}

// ---------- Photos ----------
// A photo is a normal msg whose text is the picture written as text (a "data URL").
// So resend, acks, the database and offline sync all work for photos with no extra code.
function isPhoto(text) {
  return typeof text === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(text);
}

// Short words for a message: used in the chat list preview and reply quotes.
function shortText(message) {
  return isPhoto(message.text) ? "Photo" : message.text;
}

// ---------- Messages ----------
function formatTime(ms) {
  const time = new Date(ms);
  if (Number.isNaN(time.getTime())) return "";
  return time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(ms) {
  const day = new Date(ms).toDateString();
  if (day === new Date().toDateString()) return "Today";
  if (day === new Date(Date.now() - 86400000).toDateString()) return "Yesterday";
  return new Date(ms).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
}

// keepScroll = true when only a status/reaction changed, so the view doesn't jump to the bottom.
// What renderMessages drew last time, so it can tell which messages are new and which ticks changed.
// The first time a chat is drawn (opening it, history after login) nothing moves.
// The chat is redrawn from scratch often (every ack), so remember WHEN each motion started and let a
// redrawn bubble carry on from there (a negative animation-delay) instead of starting again or stopping.
const drawn = { contact: "", status: {}, enterAt: {}, tickAt: {} };   // status: message id -> status shown last time
const ENTER_MS = 380;
const TICK_MS = 350;

// Give el the animation class while it is still running, continuing from where it was.
function keepMoving(el, className, startedAt, length) {
  const age = Date.now() - startedAt;
  if (!startedAt || age >= length) return;
  el.classList.add(className);
  el.style.animationDelay = -age + "ms";
}

function renderMessages(keepScroll) {
  const scrollBefore = messagesView.scrollTop;
  if (!currentContact) {
    showPlaceholder("Choose a chat, or type a username and press New chat.");
    return;
  }
  const messages = conversations.get(currentContact) || [];
  if (!messages.length) {
    drawn.contact = currentContact;   // so the very first message in this chat still rises in
    drawn.status = {};
    drawn.enterAt = {};
    drawn.tickAt = {};
    showPlaceholder(isGroup(currentContact)
      ? "No messages yet. Say hello to everyone in " + displayName(currentContact) + "."
      : "No messages yet. Say hello to " + currentContact + ".");
    return;
  }
  messagesView.replaceChildren();
  const firstDraw = drawn.contact !== currentContact;
  const drawnBefore = firstDraw ? {} : drawn.status;
  if (firstDraw) { drawn.enterAt = {}; drawn.tickAt = {}; }
  drawn.contact = currentContact;
  drawn.status = {};
  // Find where the unread messages start: the first of their last N messages.
  let newLineBefore = -1;
  if (newLine && newLine.name === currentContact) {
    let found = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].from !== myName) found = found + 1;   // their messages (in a group: anyone but me)
      if (found === newLine.count) { newLineBefore = i; break; }
    }
  }
  let previous = null;
  messages.forEach((message, index) => {
    if (index === newLineBefore) {
      const line = document.createElement("div");
      line.className = "new-line";
      line.textContent = newLine.count === 1 ? "1 new message" : newLine.count + " new messages";
      messagesView.append(line);
    }
    // A date line whenever the day changes.
    const newDay = !previous || new Date(previous.time).toDateString() !== new Date(message.time).toDateString();
    if (newDay) {
      const day = document.createElement("div");
      day.className = "day";
      day.textContent = dayLabel(message.time);
      messagesView.append(day);
    }
    // Messages from the same person within 5 minutes sit close together.
    const grouped = !newDay && index !== newLineBefore && previous.from === message.from && message.time - previous.time < 5 * 60000;

    const bubble = document.createElement("article");
    bubble.className = "message" + (message.from === myName ? " mine" : "") + (grouped ? " grouped" : "");
    if (!firstDraw && !(message.id in drawnBefore)) drawn.enterAt[message.id] = Date.now();   // new since last time
    keepMoving(bubble, "enter", drawn.enterAt[message.id], ENTER_MS);
    drawn.status[message.id] = messageStatus[message.id] || "";
    // Malak (group chat): in a group, who wrote it, above the first bubble of each run.
    const sender = groupChat.senderLabel(message, currentContact, !grouped);
    if (sender) bubble.append(sender);
    const body = document.createElement("div");
    if (isPhoto(message.text)) {
      bubble.classList.add("photo");
      const img = document.createElement("img");
      img.className = "photo-img";
      img.src = message.text;
      img.alt = "Photo from " + (message.from === myName ? "you" : message.from);
      img.addEventListener("click", (event) => {
        event.stopPropagation();   // open the photo, don't select the bubble
        openPhoto(message.text);
      });
      body.append(img);
    } else {
      body.textContent = message.text;
    }
    // Reply-to: a small quote of the message this one answers.
    // replyTo is just the id of the quoted message (saved in the database by Essaily's code).
    if (typeof message.replyTo === "string" && message.replyTo) {
      const quoted = messages.find((item) => item.id === message.replyTo);
      const quote = document.createElement("div");
      quote.className = "quote";
      const who = document.createElement("strong");
      who.textContent = quoted ? (quoted.from === myName ? "You" : quoted.from) : "Reply";
      const said = document.createElement("span");
      said.textContent = quoted ? shortText(quoted) : "to an earlier message";
      quote.append(who, said);
      bubble.append(quote);
    }
    const meta = document.createElement("div");
    meta.className = "meta";
    meta.textContent = formatTime(message.time) + (message.edited ? " · edited" : "");
    if (message.from === myName) {
      const status = messageStatus[message.id];
      const tick = document.createElement("span");
      tick.className = "tick";
      // The tick pops only when it changed since last time (e.g. ✓ became ✓✓).
      if (message.id in drawnBefore && drawnBefore[message.id] !== (status || "")) drawn.tickAt[message.id] = Date.now();
      keepMoving(tick, "pop", drawn.tickAt[message.id], TICK_MS);
      if (status === "sending") tick.textContent = " · sending…";
      else if (status === "sent") tick.textContent = " ✓";
      else if (status === "delivered") tick.textContent = " ✓✓";
      else if (status === "seen") tick.textContent = " · Seen";
      if (tick.textContent) meta.append(tick);
      if (status === "not sent") {
        bubble.classList.add("failed");
        meta.textContent += " · Not sent. Tap to retry";
        bubble.addEventListener("click", () => {
          sendMsg(message);   // same message, same id
          renderMessages();
        });
      }
    }
    bubble.append(body, meta);
    if (messageStatus[message.id] !== "not sent") {
      bubble.addEventListener("click", () => {
        selectedId = selectedId === message.id ? null : message.id;
        renderMessages(true);
      });
    }
    messagesView.append(bubble);

    // Reactions under the bubble.
    const reacted = reactions[message.id];
    if (reacted && Object.keys(reacted).length) {
      const pill = document.createElement("div");
      pill.className = "reactions" + (message.from === myName ? " mine" : "");
      pill.textContent = Object.values(reacted).join(" ");
      messagesView.append(pill);
    }

    // Tapped bubble: reaction choices, Reply, and (for your messages) its timing.
    if (selectedId === message.id) messagesView.append(makeActions(message));
    previous = message;
  });
  messagesView.scrollTop = keepScroll ? scrollBefore : messagesView.scrollHeight;
  updateTypingBubble();
}

// Three moving dots at the bottom of the open chat while the other person is typing.
const typingShown = { name: "", at: 0 };   // whose dots are showing, and since when (for the rise-in)
function updateTypingBubble() {
  const old = document.getElementById("typingBubble");
  if (old) old.remove();
  if (!currentContact || isGroup(currentContact) || !typingTimers[currentContact] || !messagesView.querySelector(".message")) {
    typingShown.name = "";   // nobody typing here (or the empty-chat placeholder is showing)
    return;
  }
  if (typingShown.name !== currentContact) { typingShown.name = currentContact; typingShown.at = Date.now(); }
  const nearBottom = messagesView.scrollHeight - messagesView.scrollTop - messagesView.clientHeight < 80;
  const bubble = document.createElement("div");
  bubble.id = "typingBubble";
  bubble.className = "typing-bubble";
  bubble.setAttribute("aria-label", currentContact + " is typing");
  bubble.append(document.createElement("i"), document.createElement("i"), document.createElement("i"));
  keepMoving(bubble, "enter", typingShown.at, 300);
  messagesView.append(bubble);
  if (nearBottom) messagesView.scrollTop = messagesView.scrollHeight;
}

function makeActions(message) {
  const row = document.createElement("div");
  row.className = "msg-actions" + (message.from === myName ? " mine" : "");
  const buttons = document.createElement("div");
  buttons.className = "action-buttons";
  REACTION_CHOICES.forEach((emoji) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "emoji" + (reactions[message.id] && reactions[message.id][myName] === emoji ? " picked" : "");
    button.textContent = emoji;
    button.setAttribute("aria-label", "React " + emoji);
    button.addEventListener("click", () => react(message, emoji));
    buttons.append(button);
  });
  const reply = document.createElement("button");
  reply.type = "button";
  reply.className = "quiet";
  reply.textContent = "Reply";
  reply.addEventListener("click", () => startReply(message));
  buttons.append(reply);
  if (canEdit(message)) {
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "quiet";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => startEdit(message));
    buttons.append(edit);
  }
  row.append(buttons);
  if (message.from === myName) {
    const timing = document.createElement("div");
    timing.className = "timing";
    timing.textContent = timingText(message.id);
    row.append(timing);
  }
  return row;
}

// "Server ack 12 ms · delivered 48 ms · 1 try"
function timingText(id) {
  const info = rttInfo[id];
  if (!info) return messageStatus[id] === "sending" ? "Waiting for the server's ack…" : "No timing: sent before this page was opened.";
  let text = info.server !== null
    ? "Server ack " + info.server + " ms"
    : "Server ack after " + info.tries + " tries (resent, so not timed)";
  if (info.delivered !== null) text += " · delivered " + info.delivered + " ms";
  if (info.server !== null) text += " · 1 try";
  return text;
}

// ---------- Reactions ----------
function react(message, emoji) {
  if (!reactions[message.id]) reactions[message.id] = {};
  const again = reactions[message.id][myName] === emoji;   // tapping the same one removes it
  if (again) delete reactions[message.id][myName];
  else reactions[message.id][myName] = emoji;
  send({ type: "react", id: message.id, from: myName, to: currentContact, emoji: again ? "" : emoji });
  selectedId = null;
  renderMessages(true);
}

// ---------- Reply-to ----------
function startReply(message) {
  cancelEdit();
  replyTarget = { id: message.id, from: message.from, text: shortText(message).slice(0, 80) };
  document.getElementById("replyName").textContent = message.from === myName ? "yourself" : message.from;
  document.getElementById("replyText").textContent = replyTarget.text;
  document.getElementById("replyBar").hidden = false;
  selectedId = null;
  renderMessages(true);
  messageInput.focus();
}

function cancelReply() {
  replyTarget = null;
  document.getElementById("replyBar").hidden = true;
}

// ---------- Editing ----------
// Only your own text messages, and only once the server has acked them
// (while a message is still being resent, changing it would mix up the copies).
function canEdit(message) {
  return message.from === myName && !isPhoto(message.text) && !waitingForAck[message.id]
    && messageStatus[message.id] !== "not sent" && !isGroup(message.to);   // group edits aren't saved by the server
}

function startEdit(message) {
  cancelReply();
  editTarget = message;
  document.getElementById("editOldText").textContent = message.text;
  document.getElementById("editBar").hidden = false;
  sendButton.textContent = "Save";
  messageInput.value = message.text;
  selectedId = null;
  renderMessages(true);
  messageInput.focus();
}

function cancelEdit() {
  if (!editTarget) return;
  editTarget = null;
  document.getElementById("editBar").hidden = true;
  sendButton.textContent = "Send";
  messageInput.value = "";
}

// Change our copy, then tell the other person: { type: "edit", id, from, to, text }.
function saveEdit(text) {
  const message = editTarget;
  cancelEdit();
  if (text === message.text) return;   // nothing changed
  message.text = text;
  message.edited = true;
  send({ type: "edit", id: message.id, from: myName, to: message.to, text: text });
  renderContacts();
  renderMessages(true);
}

// They edited one of their messages. Only accept it if that message really is theirs.
function applyEdit(m) {
  if (typeof m.id !== "string" || typeof m.text !== "string" || !m.text.trim() || isPhoto(m.text)) return;
  const message = conversationFor(m.from).find((item) => item.id === m.id);
  if (!message || message.from !== m.from || isPhoto(message.text)) return;
  message.text = m.text;
  message.edited = true;
  renderContacts();
  if (currentContact === m.from) renderMessages(true);
}

// "Online" / "Offline" / "typing…" under the name of the open chat.
function updateHeaderStatus() {
  if (!currentContact) return;
  // Malak (group chat): a group has no "online" or "typing": show its members and how many are online.
  if (isGroup(currentContact)) {
    const subtitle = document.getElementById("conversationSubtitle");
    subtitle.textContent = groupChat.headerText(currentContact);
    subtitle.className = "conv-status";
    const avatar = document.getElementById("conversationAvatar");
    avatar.hidden = false;
    avatar.className = "avatar group";
    return;
  }
  const online = onlineUsers.has(currentContact);
  const subtitle = document.getElementById("conversationSubtitle");
  const typing = Boolean(typingTimers[currentContact]);
  subtitle.textContent = typing ? "typing…" : (online ? "Online" : "Offline");
  subtitle.className = "conv-status" + (typing ? " typing" : (online ? " online" : ""));
  const avatar = document.getElementById("conversationAvatar");
  avatar.hidden = false;
  avatar.className = "avatar" + (online ? " online" : "");
}

// ---------- Seen ----------
// Tell the server we've read each of their messages. The server saves it (Essaily's
// markMessageSeen) and passes "seen" on to the sender, once per message.
function sendSeen(name) {
  if (!name || chatView.hidden || chatView.classList.contains("show-contacts")) return;
  if (document.visibilityState !== "visible") return;
  conversationFor(name).forEach((message) => {
    if (message.from !== name || lastSeenSent[message.id]) return;
    lastSeenSent[message.id] = true;
    send({ type: "seen", id: message.id, from: myName, to: name });
  });
}

// They read up to message `id`: mark that one and all our earlier messages to them as seen.
function markSeen(name, id) {
  const list = conversationFor(name);
  const upTo = list.find((message) => message.id === id);
  const limit = upTo ? upTo.time : Date.now();
  list.forEach((message) => {
    const status = messageStatus[message.id];
    if (message.from === myName && message.time <= limit && (status === "sent" || status === "delivered")) {
      messageStatus[message.id] = "seen";
    }
  });
  if (currentContact === name) renderMessages();
}

// Coming back to the tab or app counts as reading the open chat.
document.addEventListener("visibilitychange", () => sendSeen(currentContact));

function openConversation(name) {
  if (name === myName) return;
  newLine = unread[name] ? { name: name, count: unread[name] } : null;
  if (name !== currentContact) { selectedId = null; cancelReply(); cancelEdit(); }
  currentContact = name;
  unread[name] = 0;
  addContact(name);
  document.getElementById("conversationName").textContent = displayName(name);
  document.getElementById("conversationAvatar").textContent = displayName(name).slice(0, 1).toUpperCase();
  updateHeaderStatus();
  messageInput.disabled = false;
  sendButton.disabled = false;
  photoButton.disabled = false;
  document.getElementById("playButton").hidden = isGroup(name);   // games are one-to-one
  chatView.classList.remove("show-contacts");
  renderContacts();
  renderMessages();
  sendSeen(name);
  messageInput.focus();
}

// isNew = true for a live "msg" from the server, false for history.
function acceptMessage(message, isNew) {
  if (!message || typeof message.id !== "string" || !message.from || !message.to) return;
  // Malak (group chat): a group message belongs to the group's chat, whoever sent it.
  const peer = isGroup(message.to) ? message.to : (message.from === myName ? message.to : message.from);
  addContact(peer);
  if (!knownIds.has(message.id)) {
    knownIds.add(message.id);
    conversationFor(peer).push(message);
    conversationFor(peer).sort((a, b) => a.time - b.time);
    const chatIsOpen = peer === currentContact && !chatView.classList.contains("show-contacts");
    if (isNew && message.from !== myName && !chatIsOpen) unread[peer] = (unread[peer] || 0) + 1;
  }
  // Their message arrived, so they've stopped typing.
  if (!isGroup(peer) && message.from === peer) stopTyping(peer);
  renderContacts();
  if (currentContact === peer) renderMessages();
  if (isNew && message.from === peer && currentContact === peer) sendSeen(peer);
}

// ---------- Typing indicator ----------
function stopTyping(name) {
  if (!typingTimers[name]) return;
  clearTimeout(typingTimers[name]);
  delete typingTimers[name];
  renderContacts();
  updateHeaderStatus();
  updateTypingBubble();
}

function showTyping(name) {
  clearTimeout(typingTimers[name]);
  typingTimers[name] = setTimeout(() => stopTyping(name), TYPING_SHOW);
  renderContacts();
  updateHeaderStatus();
  updateTypingBubble();
}

messageInput.addEventListener("input", () => {
  if (!currentContact || isGroup(currentContact) || !messageInput.value.trim()) return;   // no typing hint in groups
  if (Date.now() - lastTypingSent < TYPING_EVERY) return;
  lastTypingSent = Date.now();
  send({ type: "typing", from: myName, to: currentContact });
});

// iPhone Safari only shows :active (the press feedback) if the page listens for touches at all.
document.addEventListener("touchstart", () => {}, { passive: true });
