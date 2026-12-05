# Message Format (Protocol 1: JSON over WebSocket)

Every message between a phone and the server is one JSON object.
Every message has a `type`. The server checks the required fields; if any is missing it replies with `error`.

## Message types

| type | Sent by | Required fields | Meaning |
|---|---|---|---|
| `register` | phone | `from`, `password` | Create an account |
| `registered` | server | `user` | Account created; the client can now log in |
| `login` | phone | `from`, `password` | Authenticate an existing account |
| `login_ok` | server | `to`, `online` | Login accepted; `online` = full list of online users (sent once, at login) |
| `history` | server | `messages` | Saved private messages involving the logged-in user |
| `msg` | phone / server | `id`, `from`, `to`, `text`, `time` | A chat message |
| `ack` | phone / server | `id`, `from` | "I received message `id`" |
| `typing` | phone / server | `from`, `to` | "I'm typing to you". Only a hint: not saved, not acked, sent at most once every 2 s; the receiver hides it after 3 s |
| `seen` | phone / server | `id` | "I've read message `id`". Sent by the reader once per message while the chat is open on screen. The server saves it (`seen` column) and passes `{ type: "seen", id, from: reader }` to the sender once; `history` returns `seen` so it survives a reload |
| `react` | phone / server | `id`, `from`, `to`, `emoji` | Emoji reaction on message `id` (`emoji: ""` removes it). Live only, not saved |
| `edit` | phone / server | `id`, `from`, `to`, `text` | "I changed the text of my message `id`". Only your own text messages (not photos), only after the server acked them. The receiver ignores it unless message `id` really is from `from`. The bubble shows "edited". The server saves it first (`editMessage`: changes the row only if `from` really sent it, sets `edited = 1`) and only then passes it on; `history` and offline sync return the new text with `edited`, so it survives a reload and reaches offline users |
| `game` | phone / server | `game`, `action`, `gid`, `from`, `to` | Mini-game frame (`game`: `ttt` / `duel` / `rps`; `action`: `invite`, `accept`, `decline`, `busy`, `quit`, `move`, `move-ack`, `start`, `tap`, `picked`, `reveal`). Tic-tac-toe moves carry a move number `n`, are acked with `move-ack` and resent every 2 s, max 5 tries. Live only |
| `group_create` | phone | `name`, `members` | Create group `name` with the creator + `members` (a list of usernames, may be empty). Name: 1–40 letters, numbers, spaces, `_` `.` `-`; unique, case-insensitive |
| `group_join` | phone | `name` | Join an existing group by its name (case-insensitive) |
| `group` | server | `name`, `members`, `by` | "You are in this group; here are its members". Sent to every online member when the group is created or someone joins (`by` = who did it). The joiner also gets the group's old messages in a `history` frame |
| `groups` | server | `groups` | Every group the user is in, as `[{ name, members }]`. Sent once, right after `login_ok` |
| `joined` | server | `user` | "This user just came online" (sent to everyone else) |
| `left` | server | `user` | "This user just went offline" (sent to everyone else) |
| `error` | server | `reason` | Something was wrong (e.g. missing field) |

## Examples

```json
{ "type": "register", "from": "Adam", "password": "correct-horse" }
{ "type": "login",    "from": "Adam", "password": "correct-horse" }
{ "type": "login_ok", "to": "Adam", "online": ["Adam", "Haya"] }
{ "type": "history", "messages": [] }
{ "type": "msg",      "id": "Adam-1", "from": "Adam", "to": "Haya", "text": "hi", "time": 1732540000 }
{ "type": "ack",      "id": "Adam-1", "from": "server" }
{ "type": "ack",      "id": "Adam-1", "from": "Haya" }
{ "type": "joined",   "user": "Malak" }
{ "type": "left",     "user": "Haya" }
{ "type": "error",    "reason": "missing field: to" }
```

A `msg` may also carry an optional `replyTo`: the `id` (a string) of the message it answers. The server saves it (`reply_to` column) and returns it in `history` and offline sync; the client shows a quote of that message.

A **photo** is a normal `msg` whose `text` is the picture as a data URL: `data:image/jpeg;base64,...` (JPEG, PNG or WebP only; the server rejects any other `data:` text). The phone shrinks it first (longest side 1280 px, JPEG), so it is usually 100–400 KB. Because it is a normal `msg`, acks, resends, saving and offline sync work unchanged. The server accepts frames up to 2 MB (`maxHttpBufferSize`).

Group messages use the same `msg` type with `to` set to `"group:<name>"`, e.g. `"to": "group:Team"`.
The same delivery rules apply (save, `ack` from `server`, resend with the same `id`, no duplicates, offline sync).
The server tracks delivery per member, and sends the sender one more `ack` with `"from": "group:<name>"`
once **every** member has acked the message (✓✓ in a group = everyone got it). Reactions also work in groups
(`react` with `to: "group:<name>"`); typing, seen, edit and games are one-to-one only.

```json
{ "type": "group_create", "name": "Team", "members": ["Haya", "Adam"] }
{ "type": "group", "name": "Team", "members": ["Malak", "Haya", "Adam"], "by": "Malak" }
{ "type": "group_join", "name": "team" }
{ "type": "groups", "groups": [{ "name": "Team", "members": ["Malak", "Haya", "Adam", "Essaily"] }] }
{ "type": "msg", "id": "Malak-a1b2-7", "from": "Malak", "to": "group:Team", "text": "hi all", "time": 1732540000000 }
{ "type": "ack", "id": "Malak-a1b2-7", "from": "server" }
{ "type": "ack", "id": "Malak-a1b2-7", "from": "group:Team" }
```

## Online list rule

The full online list is sent only once, in `login_ok`. After that the server sends only changes (`joined` / `left`), and each phone adds or removes that one name. This keeps updates tiny however many users are online.

## Field rules

- `id`: sender name + a browser-install ID + a counter that goes up by 1 for that install. This keeps simultaneous devices logged into one account from reusing the same ID.
- `time`: when the sender sent it, in milliseconds (`Date.now()` in JS). Used for ordering and for the latency test.
- `text`: plain text, not empty.

## Delivery rules (no loss, no duplication)

Same idea as TCP sequence numbers and ACKs (Lectures 6-7), one level up at the application layer.

1. Phone A sends `msg`. The server saves it and replies `ack` (from `server`).
2. If Phone A gets no ack within 3 seconds, it sends the same message again (same `id`).
3. The server keeps a list of `id`s it has seen. A repeated `id` is not saved or forwarded again, only acked again. This prevents duplicates.
4. The server forwards the `msg` to Phone B. Phone B replies `ack`.
5. A message stays "undelivered" in SQLite until Phone B's ack arrives. If B is offline, the server sends all undelivered messages after B logs in again (offline sync).
6. Phone B also ignores any `id` it has already shown, so a resend never appears twice on screen.

## Who uses what

- Malak: connections, `joined` / `left`, `group_create`, `group_join`, `group`, `groups`, group messages (`to: "group:..."`). Design notes: [CONNECTIONS_AND_GROUP_CHAT.md](CONNECTIONS_AND_GROUP_CHAT.md)
- Adam: `msg` (incl. photos), `ack`, `error`, `typing`, `seen`, `react`, `edit`, `game`, field checking, duplicate rules
- Haya: polling returns the same `msg` objects
- Essaily: `register`, `login`, `login_ok`, `history`, SQLite persistence, offline sync (rule 5)

## Accounts, history, and offline sync (Essaily)

- Usernames are 3–24 letters, numbers, or underscores. Passwords are 8–128 characters and are stored as salted scrypt hashes, never as plain text.
- SQLite stores accounts and private messages. The default file is `server/komyo.sqlite`; set `KOMYO_DATABASE` to select another path.
- On login, the server sends the account's saved conversation messages in a `history` event. Each one also has `delivered` (1 = the recipient acked it, 0 = not yet), so the client can show ✓✓ or ✓ after a reload. The client separates them into conversations by the other participant and deduplicates by message `id`.
- Every new private message is saved before it is acknowledged to its sender. A unique message ID makes a repeated send safe: the server acknowledges the retry without saving or forwarding it again.
- A recipient acknowledgement marks the stored message delivered. Unacknowledged messages remain in SQLite across server restarts and are sent when that recipient next logs in. The client acknowledges a message even if it already has that ID in its history.
