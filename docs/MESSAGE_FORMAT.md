# Message Format (Protocol 1: JSON over WebSocket)

Every message between a phone and the server is one JSON object.
Every message has a `type`. The server checks the required fields; if any is missing it replies with `error`.

## Message types

| type | Sent by | Required fields | Meaning |
|---|---|---|---|
| `login` | phone | `from`, `password` | "I am Adam, let me in" |
| `login_ok` | server | `to`, `online` | Login accepted; `online` = full list of online users (sent once, at login) |
| `msg` | phone / server | `id`, `from`, `to`, `text`, `time` | A chat message |
| `ack` | phone / server | `id`, `from` | "I received message `id`" |
| `joined` | server | `user` | "This user just came online" (sent to everyone else) |
| `left` | server | `user` | "This user just went offline" (sent to everyone else) |
| `error` | server | `reason` | Something was wrong (e.g. missing field) |

## Examples

```json
{ "type": "login",    "from": "Adam", "password": "1234" }
{ "type": "login_ok", "to": "Adam", "online": ["Adam", "Haya"] }
{ "type": "msg",      "id": "Adam-1", "from": "Adam", "to": "Haya", "text": "hi", "time": 1732540000 }
{ "type": "ack",      "id": "Adam-1", "from": "server" }
{ "type": "ack",      "id": "Adam-1", "from": "Haya" }
{ "type": "joined",   "user": "Malak" }
{ "type": "left",     "user": "Haya" }
{ "type": "error",    "reason": "missing field: to" }
```

Group messages use the same `msg` type with `to` set to `"group:<name>"`, e.g. `"to": "group:Team"`.

## Online list rule

The full online list is sent only once, in `login_ok`. After that the server sends only changes (`joined` / `left`), and each phone adds or removes that one name. This keeps updates tiny however many users are online.

## Field rules

- `id`: sender name + a counter that goes up by 1 each message (`Adam-1`, `Adam-2`, ...). Unique across the whole app.
- `time`: when the sender sent it, in milliseconds (`Date.now()` in JS). Used for ordering and for the latency test.
- `text`: plain text, not empty.

## Delivery rules (no loss, no duplication)

Same idea as TCP sequence numbers and ACKs (Lectures 6-7), one level up at the application layer.

1. Phone A sends `msg`. The server saves it and replies `ack` (from `server`).
2. If Phone A gets no ack within 3 seconds, it sends the same message again (same `id`).
3. The server keeps a list of `id`s it has seen. A repeated `id` is not saved or forwarded again, only acked again. This prevents duplicates.
4. The server forwards the `msg` to Phone B. Phone B replies `ack`.
5. A message stays "undelivered" until Phone B's ack arrives. If B is offline, the server sends all undelivered messages when B logs in again (offline sync).
6. Phone B also ignores any `id` it has already shown, so a resend never appears twice on screen.

## Who uses what

- Essaily: connections, `joined` / `left`, group messages (`to: "group:..."`)
- Adam: `msg`, `ack`, `error`, field checking, duplicate rules
- Haya: polling returns the same `msg` objects
- Malak: `login`, `login_ok`, saving messages, offline sync (rule 5)
