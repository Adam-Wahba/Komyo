# Komyo

Real-time chat app for **CSEN 503 (Introduction to Communication Networks), Winter 2026**.

One laptop runs the **server**; each team member's **phone** opens the chat web page over the same Wi-Fi.

## Stack

- **Server:** Node.js + Socket.IO
- **Client:** HTML, CSS, JavaScript (mobile-friendly web page)
- **Database:** SQLite (message history)

## Application-layer protocols

1. **Protocol 1:** our own JSON message format over WebSocket ([docs/MESSAGE_FORMAT.md](docs/MESSAGE_FORMAT.md))
2. **Protocol 2:** HTTP polling

## Extra features

- Group chat
- User registration + database message history

## Team

| Member | Role |
|---|---|
| Essaily | Accounts + SQLite history + offline sync |
| Adam | Protocol 1 (JSON) + main chat UI |
| Haya | Protocol 2 (polling) + live server stats |
| Malak | Connections + group chat |

## Folder structure

```
server/   Node.js server code
client/   Phone web page
  index.html     page layout (HTML only)
  style.css      all styles
  polling.js     Haya: WebSocket or HTTP polling transport
  groups.js      Malak: group chat
  stats.html     Haya: live server stats page
  js/            the chat page's scripts, loaded in this order:
    state.js, protocol1.js, chat.js, accounts.js (Mohamed Tarek), login-animation.js,
    chat-page.js, network-log.js, games.js, friends.js, mascot.js, connection.js,
    protocol-switch.js (Haya)
docs/     Design documents (message format, report)
tools/    Measurement scripts (scalability test)
```

## How to run

Requires Node.js 22.5 or newer (for the built-in `node:sqlite` module).

```sh
npm install
npm start            # same as: node server/server.js
```

On start the server prints the exact address for the phones, e.g. `On a phone (Wi-Fi): http://192.168.1.5:3000`. Open that on each phone on the same Wi-Fi, or `http://localhost:3000` on the laptop. Set `PORT` to use another port. If phones can't connect, see [Connection checklist](docs/CONNECTIONS_AND_GROUP_CHAT.md#connection-checklist-before-the-demo).

Scalability test (server running in another terminal): `npm run test:scale`. The server creates `server/komyo.sqlite` on first start. Set `KOMYO_DATABASE` to use a different database file.

Accounts require a username of 3–24 letters, numbers, or underscores and a password of 8–128 characters. Passwords are stored as salted scrypt hashes. Private message history and messages awaiting recipient acknowledgement are stored in SQLite.
