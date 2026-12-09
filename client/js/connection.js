// Protocol 1, receiving side (Adam): opens the connection (WebSocket or polling, client/polling.js)
// and handles every frame the server sends. Account frames go to accounts.js, group frames to groups.js.

const socket = createTransport();   // Haya: WebSocket or HTTP polling (client/polling.js)

// ---------- Server connection ----------
socket.on("connect", () => {
  connected = true;
  const status = document.getElementById("connectionStatus");
  status.textContent = "Connected";
  status.classList.add("on");
  if (credentials && authView.hidden) logIn();
  else if (credentials && authAction === "register") {
    send({ type: "register", from: credentials.username, password: credentials.password });
  } else if (credentials) logIn();
});

socket.on("disconnect", () => {
  connected = false;
  const status = document.getElementById("connectionStatus");
  status.textContent = "Reconnecting";
  status.classList.remove("on");
});

socket.on("message", (message) => {
  // The loss simulator can also "lose" frames on the way in (acks, msgs, game moves).
  if (pretendLost(message)) { logFrame("in", message, true); return; }
  logFrame("in", message, false);
  if (message.type === "registered") {
    onRegistered();   // Mohamed Tarek: client/js/accounts.js
  } else if (message.type === "login_ok") {
    onLoginOk(message);   // Mohamed Tarek: client/js/accounts.js
  } else if (groupChat.handleFrame(message)) {
    // Malak (group chat): "groups" / "group" frames, handled in client/groups.js.
  } else if (message.type === "joined") {
    onlineUsers.add(message.user);
    renderContacts();
    updateHeaderStatus();
  } else if (message.type === "left") {
    onlineUsers.delete(message.user);
    stopTyping(message.user);
    renderContacts();
    updateHeaderStatus();
  } else if (message.type === "typing") {
    if (message.from && message.from !== myName) showTyping(message.from);
  } else if (message.type === "history") {
    loadHistory(message.messages || []);   // Mohamed Tarek: client/js/accounts.js
  } else if (message.type === "msg") {
    acceptMessage(message, true);
    send({ type: "ack", id: message.id, from: myName });
  } else if (message.type === "ack") {
    if (message.from === "server") {
      const entry = waitingForAck[message.id];
      if (entry) {
        clearTimeout(entry.timer);
        delete waitingForAck[message.id];
        // RTT = time from sending to the server's ack. Like TCP (Karn's rule), a message that
        // was resent isn't timed, because we can't tell which copy this ack belongs to.
        const rtt = entry.tries === 1 ? Date.now() - entry.firstSent : null;
        rttInfo[message.id] = { firstSent: entry.firstSent, tries: entry.tries, server: rtt, delivered: null };
        if (rtt !== null) {
          netStats.rtts.push(rtt);
          if (netStats.rtts.length > 20) netStats.rtts.shift();
        }
      }
      // Never move a message backwards (seen > delivered > sent).
      if (messageStatus[message.id] !== "delivered" && messageStatus[message.id] !== "seen") messageStatus[message.id] = "sent";
    } else {
      const info = rttInfo[message.id];
      if (info && info.delivered === null) {
        info.delivered = Date.now() - info.firstSent;
        if (info.tries === 1) {   // same rule as RTT: resent messages aren't timed
          netStats.delivered.push(info.delivered);
          if (netStats.delivered.length > 20) netStats.delivered.shift();
        }
      }
      if (messageStatus[message.id] !== "seen") messageStatus[message.id] = "delivered";
    }
    renderMessages(true);
  } else if (message.type === "seen") {
    if (message.from && typeof message.id === "string") markSeen(message.from, message.id);
  } else if (message.type === "react") {
    if (message.from && typeof message.id === "string") {
      if (!reactions[message.id]) reactions[message.id] = {};
      if (message.emoji) reactions[message.id][message.from] = message.emoji;
      else delete reactions[message.id][message.from];
      if (currentContact === message.from || currentContact === message.to) renderMessages(true);
    }
  } else if (message.type === "edit") {
    if (message.from && message.from !== myName) applyEdit(message);
  } else if (message.type === "game") {
    onGameFrame(message);
  } else if (message.type === "error") {
    if (!authView.hidden) {
      resetPacket();   // e.g. wrong password: stop the log in animation
      setBusy(false);
      setNotice(message.reason);
    } else if (groupChat.handleError(message.reason)) {
      // Malak (group chat): the answer to our create/join (e.g. "already exists"), shown in the group panel.
    } else {
      // Errors have no id, so a retrying message would show it on every try. Show it once only.
      let showIt = true;
      for (const id in waitingForAck) {
        if (waitingForAck[id].errorShown) showIt = false;
        waitingForAck[id].errorShown = true;
      }
      if (showIt) showError(message.reason);
    }
  }
});
