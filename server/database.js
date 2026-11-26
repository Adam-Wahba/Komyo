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
    delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered IN (0, 1))
  );

  CREATE INDEX IF NOT EXISTS messages_by_conversation
    ON messages(sender, recipient, time);
  CREATE INDEX IF NOT EXISTS messages_for_offline_delivery
    ON messages(recipient, delivered, time);
`);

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
  INSERT OR IGNORE INTO messages (id, sender, recipient, text, time)
  VALUES (?, ?, ?, ?, ?)
`);
const userHistory = db.prepare(`
  SELECT id, sender AS "from", recipient AS "to", text, time, delivered
  FROM messages
  WHERE sender = ? OR recipient = ?
  ORDER BY time, id
`);
const pendingMessages = db.prepare(`
  SELECT id, sender AS "from", recipient AS "to", text, time
  FROM messages WHERE recipient = ? AND delivered = 0
  ORDER BY time, id
`);
const markDelivered = db.prepare(`
  UPDATE messages SET delivered = 1 WHERE id = ? AND recipient = ?
`);
const messageSender = db.prepare(`SELECT sender FROM messages WHERE id = ?`);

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
  return insertMessage.run(message.id, message.from, message.to, message.text, message.time).changes === 1;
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

module.exports = { register, authenticate, resolveUsername, saveMessage, history, undelivered, acknowledge };
