// Accounts (Mohamed Tarek): the log in / create account form, and the register, registered, login,
// login_ok and history frames. Code written by Mohamed Tarek, moved here from index.html.

// ---------- Login / register page ----------
function logIn() {
  if (!credentials || !connected) return;
  send({ type: "login", from: credentials.username, password: credentials.password });
  if (!authView.hidden) startPacket();
}

function setAuthMode(mode) {
  authAction = mode;
  const register = mode === "register";
  document.getElementById("authTitle").textContent = register ? "Create an account" : "Log in";
  document.getElementById("authSub").textContent = register ? "Pick a username your team will recognise." : "Welcome back.";
  document.getElementById("switchText").textContent = register ? "Already have an account?" : "New to Komyo?";
  document.getElementById("switchMode").textContent = register ? "Log in" : "Create an account";
  document.getElementById("confirmField").hidden = !register;
  document.getElementById("usernameHint").hidden = !register;
  document.getElementById("passwordHint").hidden = !register;
  document.getElementById("password").autocomplete = register ? "new-password" : "current-password";
  setBusy(false);
  setNotice("");
}

document.getElementById("switchMode").addEventListener("click", () => {
  setAuthMode(authAction === "login" ? "register" : "login");
});

document.getElementById("authForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const username = document.getElementById("username").value.trim();
  const password = document.getElementById("password").value;
  if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) { setNotice("Username must be 3–24 letters, numbers or underscores."); return; }
  if (password.length < 8) { setNotice("Password must be at least 8 characters."); return; }
  if (authAction === "register" && password !== document.getElementById("confirm").value) {
    setNotice("The two passwords don't match.");
    return;
  }
  credentials = { username, password };
  myName = username;
  setNotice("");
  setBusy(true);
  if (!connected) { setNotice("Waiting for the server…"); return; }   // the connect handler sends it
  if (authAction === "register") send({ type: "register", from: username, password });
  else logIn();
});

// "registered": the account exists now, so log straight in with the same name and password.
function onRegistered() {
  authAction = "login";
  setNotice("Account created. Signing you in…", true);
  logIn();
}

// "login_ok": we are in. "online" is the full list of who is online (sent only once, at login).
function onLoginOk(message) {
  myName = message.to;
  document.getElementById("myNameLabel").textContent = myName;
  // Open the chats now, or when the log in animation has reached the server.
  whenPacketDone(() => {
    authView.hidden = true;
    chatView.hidden = false;
    if (!currentContact) chatView.classList.add("show-contacts");
    setBusy(false);
    setNotice("");
    komyoGreet();
  });
  onlineUsers.clear();
  (message.online || []).forEach((name) => onlineUsers.add(name));
  renderContacts();
  renderMessages();
  updateHeaderStatus();
}

// "history": every saved private message that involves us. Rebuilds one chat per person and the
// ✓ / ✓✓ / Seen marks, so a reload or another device shows the same chats.
function loadHistory(messages) {
  messages.forEach((old) => {
    // A saved message already reached the server (✓); delivered = 1 means the receiver acked it (✓✓).
    if (old.from === myName && !messageStatus[old.id]) {
      messageStatus[old.id] = old.seen ? "seen" : (old.delivered ? "delivered" : "sent");
    }
    if (old.from !== myName && old.seen) lastSeenSent[old.id] = true;   // already reported
    acceptMessage(old, false);
  });
  if (currentContact) renderMessages();
}
