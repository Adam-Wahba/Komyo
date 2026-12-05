// SQLite persistence for accounts, chat history, and messages awaiting delivery.
// Node.js 22.5+ provides the built-in node:sqlite module.
const { DatabaseSync } = require("node:sqlite");
const { randomBytes, scryptSync, timingSafeEqual } = require("node:crypto");
const path = require("node:path");

const databasePath = process.env.KOMYO_DATABASE || path.join(__dirname, "komyo.sqlite");
const db = new DatabaseSync(databasePath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY COLLATE NOCASE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    sender TEXT NOT NULL REFERENCES users(username),
    recipient TEXT NOT NULL REFERENCES users(username),
    text TEXT NOT NULL,
    time INTEGER NOT NULL,
    delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1)),
    seen INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1)),
    reply_to TEXT,
    edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1))
  );

  CREATE INDEX IF NOT EXISTS messages_by_conversation
    ON messages(sender, recipient, time);
  CREATE INDEX IF NOT EXISTS messages_for_offline_delivery
    ON messages(recipient, delivered, time);
`);

// Upgrade databases created before reply and seen persistence was added.
const messageColumns = new Set(db.prepare(`PRAGMA table_info(messages)`).all().map((column) => column.name));
if (!messageColumns.has("seen")) db.exec(`ALTER TABLE messages ADD COLUMN seen INTEGER NOT NULL DEFAULT 0 CHECK (seen IN (0, 1))`);
if (!messageColumns.has("reply_to")) db.exec(`ALTER TABLE messages ADD COLUMN reply_to TEXT`);
if (!messageColumns.has("edited")) db.exec(`ALTER TABLE messages ADD COLUMN edited INTEGER NOT NULL DEFAULT 0 CHECK (edited IN (0, 1))`);

const createUser = db.prepare(`
  INSERT INTO users (username, password_salt, password_hash, created_at)
  VALUES (?, ?, ?, ?)
`);
const findUser = db.prepare(`
  SELECT username, password_salt, password_hash
  FROM users WHERE username = ?
`);
const findUsername = db.prepare(`SELECT username FROM users WHERE username = ?`);
const insertMessage = db.prepare(`
  INSERT OR IGNORE INTO messages (id, sender, recipient, text, time, reply_to)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const userHistory = db.prepare(`
  SELECT id, sender AS "from", recipient AS "to", text, time, delivered,
         reply_to AS "replyTo", seen, edited
  FROM messages
  WHERE sender = ? OR recipient = ?
  ORDER BY time, id
`);
const pendingMessages = db.prepare(`
  SELECT id, sender AS "from", recipient AS "to", text, time,
         reply_to AS "replyTo", seen, edited
  FROM messages WHERE recipient = ? AND delivered = 0
  ORDER BY time, id
`);
const markDelivered = db.prepare(`
  UPDATE messages SET delivered = 1 WHERE id = ? AND recipient = ?
`);
const markSeen = db.prepare(`UPDATE messages SET seen = 1 WHERE id = ? AND recipient = ?`);
const messageSender = db.prepare(`SELECT sender FROM messages WHERE id = ?`);
// Adam (edit): only the person who sent a message can change its text.
const updateText = db.prepare(`UPDATE messages SET text = ?, edited = 1 WHERE id = ? AND sender = ?`);

function validUsername(username) {
  return typeof username === "string" && /^[a-zA-Z0-9_]{3,24}$/.test(username);
}

function validPassword(password) {
  return typeof password === "string" && password.length >= 8 && password.length <= 128;
}

function register(username, password) {
  if (!validUsername(username)) return { ok: false, reason: "Username must be 3–24 letters, numbers, or underscores." };
  if (!validPassword(password)) return { ok: false, reason: "Password must be 8–128 characters." };

  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  try {
    createUser.run(username, salt, hash, Date.now());
    return { ok: true, username };
  } catch (error) {
    if (error.code === "ERR_SQLITE_ERROR" && [1555, 2067].includes(error.errcode)) {
      return { ok: false, reason: "That username is already registered." };
    }
    throw error;
  }
}

function authenticate(username, password) {
  if (!validUsername(username) || typeof password !== "string") return null;
  const user = findUser.get(username);
  if (!user) return null;
  const actual = scryptSync(password, user.password_salt, 64);
  const expected = Buffer.from(user.password_hash, "hex");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  return user.username;
}

function resolveUsername(username) {
  return typeof username === "string" ? findUsername.get(username)?.username || null : null;
}

function saveMessage(message) {
  return insertMessage.run(message.id, message.from, message.to, message.text, message.time,
    typeof message.replyTo === "string" ? message.replyTo : null).changes === 1;
}

function history(username) {
  return userHistory.all(username, username);
}

function undelivered(username) {
  return pendingMessages.all(username);
}

function acknowledge(messageId, recipient) {
  const result = markDelivered.run(messageId, recipient);
  return result.changes === 1 ? messageSender.get(messageId)?.sender || null : null;
}

function markMessageSeen(messageId, recipient) {
  const result = markSeen.run(messageId, recipient);
  return result.changes === 1 ? messageSender.get(messageId)?.sender || null : null;
}

function editMessage(messageId, sender, text) {
  return updateText.run(text, messageId, sender).changes === 1;
}

// ---------------------------------------------------------------------------
// Malak (group chat): groups, their members, and group messages.
//
// A group message is stored ONCE in group_messages. Delivery is tracked per member in
// group_deliveries (one row per member except the sender), so the same rules as private
// messages hold for groups: save before ack, a member who is offline gets the message
// on their next login, and a row is marked delivered only after THAT member acks it.
// ---------------------------------------------------------------------------
db.exec(`
  CREATE TABLE IF NOT EXISTS chat_groups (
    name TEXT PRIMARY KEY COLLATE NOCASE,
    created_by TEXT NOT NULL REFERENCES users(username),
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS group_members (
    group_name TEXT NOT NULL REFERENCES chat_groups(name),
    username TEXT NOT NULL REFERENCES users(username),
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (group_name, username)
  );

  CREATE TABLE IF NOT EXISTS group_messages (
    id TEXT PRIMARY KEY,
    group_name TEXT NOT NULL REFERENCES chat_groups(name),
    sender TEXT NOT NULL REFERENCES users(username),
    text TEXT NOT NULL,
    time INTEGER NOT NULL,
    reply_to TEXT
  );

  CREATE TABLE IF NOT EXISTS group_deliveries (
    message_id TEXT NOT NULL REFERENCES group_messages(id),
    username TEXT NOT NULL REFERENCES users(username),
    delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1)),
    PRIMARY KEY (message_id, username)
  );

  CREATE INDEX IF NOT EXISTS group_members_by_user ON group_members(username);
  CREATE INDEX IF NOT EXISTS group_messages_by_group ON group_messages(group_name, time);
  CREATE INDEX IF NOT EXISTS group_deliveries_pending ON group_deliveries(username, delivered);
`);

const insertGroup = db.prepare(`INSERT INTO chat_groups (name, created_by, created_at) VALUES (?, ?, ?)`);
const findGroupName = db.prepare(`SELECT name FROM chat_groups WHERE name = ?`);
const insertMember = db.prepare(`INSERT OR IGNORE INTO group_members (group_name, username, joined_at) VALUES (?, ?, ?)`);
const membersOf = db.prepare(`SELECT username FROM group_members WHERE group_name = ? ORDER BY joined_at, username`);
const isMemberStmt = db.prepare(`SELECT 1 AS yes FROM group_members WHERE group_name = ? AND username = ?`);
const groupsOfUser = db.prepare(`SELECT group_name AS name FROM group_members WHERE username = ? ORDER BY group_name`);
const insertGroupMessage = db.prepare(`
  INSERT OR IGNORE INTO group_messages (id, group_name, sender, text, time, reply_to)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const insertDelivery = db.prepare(`INSERT OR IGNORE INTO group_deliveries (message_id, username) VALUES (?, ?)`);
// The "to" of a group message is always written as "group:<name>", same as on the wire.
// delivered = 1 only when EVERY member it was sent to has acked it (so the sender's ✓✓ means "everyone got it").
const groupHistoryStmt = db.prepare(`
  SELECT gm.id, gm.sender AS "from", 'group:' || gm.group_name AS "to", gm.text, gm.time,
         gm.reply_to AS "replyTo",
         NOT EXISTS (SELECT 1 FROM group_deliveries d WHERE d.message_id = gm.id AND d.delivered = 0) AS delivered
  FROM group_messages gm
  JOIN group_members m ON m.group_name = gm.group_name AND m.username = ?
  ORDER BY gm.time, gm.id
`);
const groupMessagesOfGroup = db.prepare(`
  SELECT gm.id, gm.sender AS "from", 'group:' || gm.group_name AS "to", gm.text, gm.time,
         gm.reply_to AS "replyTo"
  FROM group_messages gm WHERE gm.group_name = ?
  ORDER BY gm.time, gm.id
`);
const pendingGroupStmt = db.prepare(`
  SELECT gm.id, gm.sender AS "from", 'group:' || gm.group_name AS "to", gm.text, gm.time,
         gm.reply_to AS "replyTo"
  FROM group_deliveries d JOIN group_messages gm ON gm.id = d.message_id
  WHERE d.username = ? AND d.delivered = 0
  ORDER BY gm.time, gm.id
`);
const markGroupDelivered = db.prepare(`UPDATE group_deliveries SET delivered = 1 WHERE message_id = ? AND username = ? AND delivered = 0`);
const groupMessageInfo = db.prepare(`SELECT sender, group_name FROM group_messages WHERE id = ?`);
const stillPending = db.prepare(`SELECT COUNT(*) AS n FROM group_deliveries WHERE message_id = ? AND delivered = 0`);

// Runs fn inside one SQLite transaction: either every row is written or none is.
function inTransaction(fn) {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

// 1-40 characters: letters, numbers, spaces, _ . - (no ":" so "group:<name>" is never ambiguous).
function validGroupName(name) {
  return typeof name === "string" && name === name.trim() && /^[A-Za-z0-9 _.-]{1,40}$/.test(name);
}

// Returns the stored spelling of a group name ("team" -> "Team"), or null if there is no such group.
function resolveGroup(name) {
  return typeof name === "string" ? findGroupName.get(name)?.name || null : null;
}

function groupMembers(groupName) {
  return membersOf.all(groupName).map((row) => row.username);
}

function isGroupMember(groupName, username) {
  return Boolean(isMemberStmt.get(groupName, username));
}

// Creates the group with the creator plus `members` (already-resolved usernames) in one transaction.
function createGroup(name, creator, members) {
  if (!validGroupName(name)) return { ok: false, reason: "Group name must be 1–40 letters, numbers, spaces, _ . or -." };
  if (resolveGroup(name)) return { ok: false, reason: "A group called \"" + name + "\" already exists. Join it instead." };
  const now = Date.now();
  inTransaction(() => {
    insertGroup.run(name, creator, now);
    for (const username of new Set([creator, ...members])) insertMember.run(name, username, now);
  });
  return { ok: true, name, members: groupMembers(name) };
}

function joinGroup(name, username) {
  const groupName = resolveGroup(name);
  if (!groupName) return { ok: false, reason: "There is no group called \"" + name + "\"." };
  insertMember.run(groupName, username, Date.now());
  return { ok: true, name: groupName, members: groupMembers(groupName) };
}

// Every group this user belongs to, with its members: sent once at login.
function groupsFor(username) {
  return groupsOfUser.all(username).map((row) => ({ name: row.name, members: groupMembers(row.name) }));
}

// Saves a group message plus one "not delivered yet" row per other member.
// Returns false when the id was already saved (a resend): the caller acks it but does not forward it again.
function saveGroupMessage(message, groupName) {
  return inTransaction(() => {
    const inserted = insertGroupMessage.run(message.id, groupName, message.from, message.text, message.time,
      typeof message.replyTo === "string" ? message.replyTo : null).changes === 1;
    if (!inserted) return false;
    for (const member of groupMembers(groupName)) {
      if (member !== message.from) insertDelivery.run(message.id, member);
    }
    return true;
  });
}

function groupHistory(username) {
  return groupHistoryStmt.all(username);
}

function groupMessages(groupName) {
  return groupMessagesOfGroup.all(groupName);
}

function undeliveredGroup(username) {
  return pendingGroupStmt.all(username);
}

// A member acked a group message. Returns null if nothing changed (not a group message, or already acked);
// otherwise { sender, group, everyone } where everyone = true once the last member has acked it.
function acknowledgeGroup(messageId, username) {
  if (markGroupDelivered.run(messageId, username).changes !== 1) return null;
  const info = groupMessageInfo.get(messageId);
  return { sender: info.sender, group: info.group_name, everyone: stillPending.get(messageId).n === 0 };
}

module.exports = {
  register, authenticate, resolveUsername, saveMessage, history, undelivered, acknowledge, markMessageSeen, editMessage,
  validGroupName, resolveGroup, groupMembers, isGroupMember, createGroup, joinGroup, groupsFor,
  saveGroupMessage, groupHistory, groupMessages, undeliveredGroup, acknowledgeGroup,
};
