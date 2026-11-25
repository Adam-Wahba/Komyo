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
| Malak | Accounts + SQLite history + offline sync |
| Adam | Protocol 1 (JSON) + main chat UI |
| Haya | Protocol 2 (polling) + live server stats |
| Essaily | Connections + group chat |

## Folder structure

```
server/   Node.js server code
client/   Phone web page (HTML, CSS, JS)
docs/     Design documents (message format, report)
```

## How to run

_Coming soon._
