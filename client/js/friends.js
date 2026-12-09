// Friends list (Adam): screens only, nothing is sent to the server yet.

// ---------- Friends list (screen only for now) ----------
// Nothing here is sent to the server yet. The buttons only change this page, so we can see
// how it looks. Later, friend requests become real protocol frames saved in the database.
const peopleList = document.getElementById("peopleList");
const peopleSearch = document.getElementById("peopleSearch");
const friendState = {};        // name -> "requested" or "friend" (this page only)
const friendRequests = [];     // names that asked to be your friend (empty until the protocol exists)

function showTab(tab) {
  const people = tab === "people";
  document.getElementById("chatsTab").classList.toggle("active", !people);
  document.getElementById("peopleTab").classList.toggle("active", people);
  document.getElementById("chatsTab").setAttribute("aria-selected", String(!people));
  document.getElementById("peopleTab").setAttribute("aria-selected", String(people));
  contactList.hidden = people;
  peopleList.hidden = !people;
  peopleSearch.hidden = !people;
  document.getElementById("addContactForm").hidden = people;
  document.getElementById("newGroupButton").hidden = people;
  renderPeople();
  placeKomyo();
}
document.getElementById("chatsTab").addEventListener("click", () => showTab("chats"));
document.getElementById("peopleTab").addEventListener("click", () => showTab("people"));
peopleSearch.addEventListener("input", renderPeople);

function makePill(label, style, onClick) {
  const pill = document.createElement("button");
  pill.type = "button";
  pill.className = "pill" + (style ? " " + style : "");
  pill.textContent = label;
  pill.addEventListener("click", onClick);
  return pill;
}

function makePerson(name, subText, subOnline) {
  const row = document.createElement("div");
  row.className = "person";
  const text = document.createElement("span");
  text.className = "person-text";
  const label = document.createElement("span");
  label.className = "person-name";
  label.textContent = name;
  const sub = document.createElement("span");
  sub.className = "person-sub" + (subOnline ? " online" : "");
  sub.textContent = subText;
  text.append(label, sub);
  row.append(makeAvatar(name), text);
  return row;
}

function renderPeople() {
  const badge = document.getElementById("requestBadge");
  badge.hidden = !friendRequests.length;
  badge.textContent = friendRequests.length;
  if (peopleList.hidden) return;
  peopleList.replaceChildren();
  const filter = peopleSearch.value.trim().toLowerCase();

  const note = document.createElement("div");
  note.className = "preview-note";
  note.textContent = "Preview: friend requests aren't sent yet.";
  peopleList.append(note);

  // Requests: someone asked to be your friend.
  const requestLabel = document.createElement("div");
  requestLabel.className = "people-label";
  requestLabel.textContent = "Friend requests";
  peopleList.append(requestLabel);
  if (!friendRequests.length) {
    const empty = document.createElement("div");
    empty.className = "people-empty";
    empty.textContent = "No requests right now.";
    peopleList.append(empty);
  }
  friendRequests.forEach((name) => {
    const row = makePerson(name, "New request", false);
    row.classList.add("request");
    const decline = document.createElement("button");
    decline.type = "button";
    decline.className = "pill-x";
    decline.textContent = "✕";
    decline.setAttribute("aria-label", "Decline " + name);
    decline.addEventListener("click", () => { friendRequests.splice(friendRequests.indexOf(name), 1); renderPeople(); });
    row.append(makePill("Accept", "solid", () => {
      friendRequests.splice(friendRequests.indexOf(name), 1);
      friendState[name] = "friend";
      renderPeople();
    }), decline);
    peopleList.append(row);
  });

  // Everyone we know of. For now that's your chats + who's online; later the server sends the full list.
  const everyoneLabel = document.createElement("div");
  everyoneLabel.className = "people-label";
  everyoneLabel.textContent = "Everyone on Komyo";
  peopleList.append(everyoneLabel);
  const names = [...new Set([...contacts, ...onlineUsers])]
    .filter((name) => !isGroup(name) && name !== myName && name.toLowerCase().includes(filter))
    .sort((a, b) => (onlineUsers.has(b) - onlineUsers.has(a)) || a.localeCompare(b));
  if (!names.length) {
    const empty = document.createElement("div");
    empty.className = "people-empty";
    empty.textContent = filter ? "Nobody called \"" + filter + "\"." : "Nobody here yet.";
    peopleList.append(empty);
  }
  names.forEach((name) => {
    const online = onlineUsers.has(name);
    const row = makePerson(name, online ? "Online" : "Offline", online);
    const state = friendState[name];
    if (state === "friend") {
      row.append(makePill("Friends", "muted", () => { showTab("chats"); openConversation(name); }));
    } else if (state === "requested") {
      row.append(makePill("Requested", "muted", () => { delete friendState[name]; renderPeople(); }));
    } else {
      row.append(makePill("Add friend", "", () => { friendState[name] = "requested"; renderPeople(); }));
    }
    peopleList.append(row);
  });
}
