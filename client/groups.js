// Group chat on the phone (Malak)
//
// Everything the phone needs for groups lives in this file:
//   - the group list ("group:<name>" -> members), filled from the server's "groups" / "group" frames,
//   - the New group / Join group panel (its HTML is in index.html, id="groupPanel"),
//   - the group-only parts of the chat screen: the header line and the sender's name above a bubble.
//
// A group chat is keyed "group:<name>", exactly the "to" of its messages (docs/MESSAGE_FORMAT.md),
// so the chat page stores, sorts and shows group messages with the same code as private ones.
//
// index.html loads this file, then creates the module once:
//   const groupChat = GroupChat.create({ send, addContact, openConversation, ... });
// The functions it passes in are the ONLY things this file uses from the chat page, so the
// dependency is visible in one place instead of hidden in shared global variables.

const GroupChat = (function () {
  const PREFIX = "group:";

  // "group:Team" -> true, "Adam" -> false
  function isGroup(key) {
    return typeof key === "string" && key.startsWith(PREFIX);
  }

  // What to show for a chat-list key: "group:Team" -> "Team", "Adam" -> "Adam".
  function displayName(key) {
    return isGroup(key) ? key.slice(PREFIX.length) : key;
  }

  // Same rule as the server (server/database.js validGroupName): 1-40 letters, numbers,
  // spaces, _ . or -. No ":" so "group:<name>" can never be confused with a username.
  function validName(name) {
    return /^[A-Za-z0-9 _.-]{1,40}$/.test(name);
  }

  // app = what this file needs from the chat page:
  //   send(frame)            send one JSON frame to the server (WebSocket or polling)
  //   addContact(key)        put a chat in the chat list
  //   openConversation(key)  open a chat
  //   refreshHeader()        redraw the line under the open chat's name
  //   makeAvatar(name)       the round letter avatar used everywhere
  //   myName()               the logged-in username
  //   currentChat()          key of the open chat ("" if none)
  //   people()               usernames you could add: your chats + who is online
  //   isOnline(name)         is this user online right now?
  function create(app) {
    const groups = new Map();      // "group:<name>" -> [members]
    let pending = false;           // waiting for the server to answer our create/join
    const panel = document.getElementById("groupPanel");
    const createButton = document.getElementById("groupCreate");
    const joinButton = document.getElementById("groupJoin");
    const nameInput = document.getElementById("groupName");
    const joinInput = document.getElementById("joinName");
    const notice = document.getElementById("groupNotice");

    // ---------- The panel ----------
    function chosenMembers() {
      return [...document.querySelectorAll("#memberList input:checked")].map((box) => box.value);
    }

    function updateForm() {
      document.getElementById("memberCount").textContent = chosenMembers().length + " selected";
      // Members are optional: others can also join later by typing the group's name.
      createButton.disabled = pending || !nameInput.value.trim();
      joinButton.disabled = pending || !joinInput.value.trim();
    }

    function openPanel() {
      const list = document.getElementById("memberList");
      list.replaceChildren();
      const people = app.people().filter((name) => !isGroup(name) && name !== app.myName());
      if (!people.length) {
        const empty = document.createElement("div");
        empty.className = "group-notice";
        empty.textContent = "Nobody to add yet. Create the group anyway and others can join it by its name.";
        list.append(empty);
      }
      people.sort((a, b) => a.localeCompare(b)).forEach((name) => {
        const row = document.createElement("label");
        row.className = "member";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.value = name;
        box.addEventListener("change", updateForm);
        const label = document.createElement("span");
        label.textContent = name;
        row.append(box, app.makeAvatar(name), label);
        list.append(row);
      });
      nameInput.value = "";
      joinInput.value = "";
      notice.textContent = "";
      pending = false;
      updateForm();
      panel.hidden = false;
      nameInput.focus();
    }

    function closePanel() {
      panel.hidden = true;
    }

    // Send group_create or group_join. The answer is a "group" frame (handleFrame) or an "error" (handleError).
    function ask(frame, waitingText) {
      if (!validName(frame.name)) {
        notice.textContent = "Use 1–40 letters, numbers, spaces, _ . or -.";
        return;
      }
      pending = true;
      updateForm();
      notice.textContent = waitingText;
      app.send(frame);
    }

    function createGroup() {
      const name = nameInput.value.trim();
      ask({ type: "group_create", name: name, members: chosenMembers() }, "Creating " + name + "…");
    }

    function joinGroup() {
      const name = joinInput.value.trim();
      ask({ type: "group_join", name: name }, "Joining " + name + "…");
    }

    document.getElementById("newGroupButton").addEventListener("click", openPanel);
    nameInput.addEventListener("input", updateForm);
    joinInput.addEventListener("input", updateForm);
    joinButton.addEventListener("click", joinGroup);
    joinInput.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();   // don't submit the create form
      if (!joinButton.disabled) joinGroup();
    });
    document.getElementById("groupForm").addEventListener("submit", (event) => {
      event.preventDefault();
      createGroup();
    });
    document.getElementById("groupCancel").addEventListener("click", closePanel);
    panel.addEventListener("click", (event) => { if (event.target === panel) closePanel(); });
    document.addEventListener("keydown", (event) => { if (event.key === "Escape") closePanel(); });

    // ---------- Frames from the server ----------
    // Remember one group we're in and put it in the chat list. Returns its key.
    function remember(group) {
      if (!group || typeof group.name !== "string" || !Array.isArray(group.members)) return null;
      const key = PREFIX + group.name;
      groups.set(key, group.members);
      app.addContact(key);
      if (app.currentChat() === key) app.refreshHeader();
      return key;
    }

    // Called for every frame. Returns true if it was a group frame (handled here).
    function handleFrame(frame) {
      if (frame.type === "groups") {
        // Sent once after login_ok: every group we're in, with its members.
        (frame.groups || []).forEach(remember);
        return true;
      }
      if (frame.type === "group") {
        // A group was created with us in it, someone joined it, or we joined it.
        const key = remember(frame);
        if (key && pending && frame.by === app.myName()) {
          pending = false;
          closePanel();
          app.openConversation(key);
        }
        return true;
      }
      return false;
    }

    // Called for an "error" frame. If we were waiting for a create/join, it is the answer
    // (e.g. "already exists"): show it in the panel and return true.
    function handleError(reason) {
      if (!pending || panel.hidden) return false;
      pending = false;
      notice.textContent = reason;
      updateForm();
      return true;
    }

    // ---------- Parts of the chat screen ----------
    // The line under a group's name: "3 members · 2 online · adam, haya, malak"
    function headerText(key) {
      const members = groups.get(key) || [];
      const onlineNow = members.filter(app.isOnline).length;
      return members.length + " members · " + onlineNow + " online · " + members.join(", ");
    }

    // In a group, the sender's name goes above the first bubble of each run of their messages.
    // Returns that element, or null when none is needed.
    function senderLabel(message, chatKey, firstOfRun) {
      if (!isGroup(chatKey) || message.from === app.myName() || !firstOfRun) return null;
      const sender = document.createElement("div");
      sender.className = "sender";
      sender.textContent = message.from;
      return sender;
    }

    // Log out: forget every group.
    function reset() {
      groups.clear();
      pending = false;
      closePanel();
    }

    return { handleFrame, handleError, headerText, senderLabel, reset };
  }

  return { isGroup, displayName, create };
})();
