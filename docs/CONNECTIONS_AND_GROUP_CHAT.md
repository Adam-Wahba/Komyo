# Connections + group chat (Malak)

Scope from the work division: the server that phones connect to, many phones at once, one phone leaving
without breaking the rest, and group chat (create / join / send to everyone). Metric: scalability.

Code: `server/server.js` (connections, group routing), `server/database.js` (group tables, bottom section),
`client/groups.js` (everything group-related on the phone), `tools/scalability-test.js` (metric + group comparison).
Every part is marked with a `Malak (connections)` or `Malak (group chat)` comment.

## Network / link layer: how a phone finds the server

- Laptop and phones join the **same Wi-Fi** (same subnet, e.g. `192.168.1.0/24`). The access point
  forwards frames between them at the link layer; IP packets go straight from phone to laptop, no internet needed.
- The server listens on **`0.0.0.0:3000`**: every network card of the laptop, not only `localhost`.
  If it listened on `127.0.0.1`, only the laptop itself could connect.
- At start it prints the laptop's IPv4 address on each network card (`os.networkInterfaces()`),
  e.g. `On a phone (Wi-Fi): http://192.168.1.5:3000`. That address is what the phones type.
- The phone gets the laptop's MAC address with **ARP** before the first packet; this is done by the OS, not our code.

## Transport layer: one TCP connection per phone

- Socket.IO runs on **TCP**. Each phone holds one long-lived TCP connection to the server
  (first an HTTP request, then upgraded to a **WebSocket**). TCP gives in-order, reliable bytes between phone and server.
- **Many phones at once:** Node.js handles every socket on one event loop. `io.on("connection")` runs once
  per phone and gives that phone its own `socket` object. `users[name] → socket` maps a username to its connection.
- **Heartbeat:** `pingInterval: 10000, pingTimeout: 5000`. The server pings every phone every 10 s;
  no pong within 5 s means the phone is gone. A phone that walks out of Wi-Fi range can't send a TCP FIN,
  so without a heartbeat the server would only notice after ~45 s (Socket.IO's default).
  Trade-off: a shorter interval notices faster but sends more ping traffic.
- **One phone leaving never breaks the others:**
  - `disconnect` removes only that user from `users` and tells everyone else `left`.
  - Every frame is handled inside `try/catch`. A bad frame or a database error is logged and answered with an
    `error` to that phone only. Without this, one exception in a handler would crash Node and drop **every** phone.
  - Same account logging in on a second device: the server points `users[name]` at the new socket **first**,
    then closes the old one, so the others don't see a false `left` followed by `joined`.
- **Presence:** logged-in sockets join the `online` room. `joined` / `left` go to that room only, and only on
  real changes (the full list is sent once in `login_ok`; see "Online list rule" in MESSAGE_FORMAT.md).
- The server log shows every connection with the phone's IP and the disconnect reason
  (`transport close` = page closed, `ping timeout` = Wi-Fi lost). Useful during the demo.

## Group chat (extra feature)

- **Frames** (full table in [MESSAGE_FORMAT.md](MESSAGE_FORMAT.md)): `group_create`, `group_join` (phone → server);
  `group`, `groups` (server → phone). A group message is a normal `msg` with `"to": "group:<name>"`, so
  acks, resends, duplicate rules, photos and replies work without new code.
- **Socket.IO rooms:** each group is a room named `group:<name>`. A member's socket joins the room at login
  and when they create / join. Sending = `socket.to(room).emit(msg)`: every member in the room except the sender.
  The server doesn't loop over members by hand.
- **Database** (`server/database.js`, group section):

  | Table | Holds |
  |---|---|
  | `chat_groups` | group name (unique, case-insensitive), creator, time |
  | `group_members` | one row per (group, user) |
  | `group_messages` | each group message once (id, group, sender, text, time, replyTo) |
  | `group_deliveries` | one row per (message, member except sender), `delivered` 0/1 |

- **No loss, no duplicates in groups:** same steps as private messages, per member:
  1. The server checks that the sender is a member, then saves the message **and** one `delivered = 0` row per
     other member **in one transaction** (all rows or none), then acks the sender (`from: "server"`, ✓).
  2. A resend with the same `id` hits `INSERT OR IGNORE`: acked again, not saved or forwarded twice.
  3. Each member's phone acks; the server marks only **that member's** row delivered.
  4. When the last member's row is delivered, the sender gets `ack` with `from: "group:<name>"` (✓✓ = everyone has it).
  5. A member who was offline gets all their `delivered = 0` group messages right after login (offline sync).
- **Joining late:** the joiner gets the group's earlier messages in a `history` frame. They get no delivery rows for
  those older messages, because those were sent before they joined.
- **Rules the server enforces:** only members can send to a group; names are 1–40 letters, numbers, spaces, `_ . -`
  (no `:`, so `group:<name>` can never be confused with a username); every member in `group_create` must be a registered user.
- **Phone code:** `client/groups.js` is one module, `GroupChat`. It owns the group list, the New group / Join group
  panel, the `groups` / `group` frames and the group parts of the chat screen (header line, sender names).
  `client/js/chat-page.js` creates it once with `GroupChat.create({ send, addContact, openConversation, ... })`: those
  functions are the only things it uses from the chat page, so the dependency is in one place. `connection.js` passes
  it the `groups` / `group` / `error` frames, and `chat.js` asks it for the header line and the sender names.
- **Phone screen:** *New group* opens a panel: name + people to add (anyone you chat with or who is online), or
  *join a group* by its name. Groups appear in the chat list with a square avatar. In a group, each run of
  messages shows the sender's name, and the header shows members and how many are online.

## Metric: scalability (1 to 4 phones)

Question: does message delay grow as more phones are connected?

**Main test: real phones** (for the report)
1. Start the server. Keep every phone in the same spot for all rounds, so only the number of phones changes.
2. Each round uses a **new group with exactly the phones that are connected** (`Scale 1`, `Scale 2`, ...).
   A member who is offline never acks, so a group with offline members would never reach "delivered to all".
3. Round N: connect N phones. Phone 1 reloads the page (this resets its averages), logs in, creates group
   `Scale N` with the other N−1 phones, opens *Network log*, and sends 20 messages a few seconds apart.
   Write down **Avg RTT** (phone → server → ack) and, for N ≥ 2, **Avg delivered** (time until *every* other member acked).
   Both averages cover the last 20 timed messages; resent messages are not timed (like TCP's Karn rule).
4. Fill in the table. Don't estimate: if a round is disturbed (someone reconnects), redo it.

| Phones connected | Messages | Avg RTT to server (ms) | Avg delivered to all (ms) |
|---:|---:|---:|---:|
| 1 | 20 | — | (no other members) |
| 2 | 20 | — | — |
| 3 | 20 | — | — |
| 4 | 20 | — | — |

**Browser test: the real chat page without phones**, `npm run test:browser-scale` (first time: `npx playwright install chromium`).
Same steps as the phone test, done by a script: it opens 1-4 browser pages running the real chat page, page 1 creates
a new group with the others and sends 20 messages, and the numbers come from page 1's Network log. The pages run on
the same computer as the server, so there is no Wi-Fi hop: phones add the Wi-Fi delay on top. Results (test machine, two runs):

| Pages | Avg RTT to server (ms) | Avg delivered to all (ms) |
|---:|---:|---:|
| 1 | 13 / 11 | (no other members) |
| 2 | 13 / 15 | 17 / 19 |
| 3 | 15 / 14 | 18 / 18 |
| 4 | 15 / 18 | 19 / 22 |

**Extra test: the server alone**, `npm run test:scale` (or `--clients 1,5,10,25,50` to go past 4).
Simulated clients on the laptop: one shared clock, so the one-way fan-out delay is exact, but there is no
Wi-Fi hop. Use it to separate "the server is slower with more clients" from "the Wi-Fi is busier".
Run it on the demo laptop and paste its table into the report as a second result.

What to expect (and to check against your numbers, not to copy): the server work per message grows with the
number of members (one DB row and one send per member), so *delivered to all* should rise slowly with N while
*RTT to server* barely changes. With phones, Wi-Fi airtime is shared, so more phones can add more delay than the server does.

## Extra-feature comparison: group message vs one by one

The report needs at least one comparison for an extra feature. `npm run test:scale` prints a second table for N ≥ 2:
the same text, to the same members, sent two ways, taking turns so both see the same server and network state:

- **Group:** one `msg` with `"to": "group:<name>"`. The phone sends 1 frame; the server saves it once and copies it to the room.
- **One by one:** N−1 private `msg` frames, one per member, sent back to back by the phone.

Measured: time until the **last** member has it, and frames / bytes the **sender** uploads per message.

Measured on the server laptop (median, until the last member has it; same numbers as in the report):

| Clients | Group message | One by one | Sender uploads: group vs one by one |
|---:|---:|---:|---:|
| 2 | 9.1 ms | 8.0 ms | 1 frame, 133 B vs 1 frame, 129 B |
| 3 | 7.0 ms | 12.9 ms | 1 frame, 133 B vs 2 frames, 259 B |
| 4 | 6.3 ms | 9.0 ms | 1 frame, 133 B vs 3 frames, 388 B |
| 10 | 5.3 ms | 17.9 ms | 1 frame, 135 B vs 9 frames, 1176 B |

What to look at: the sender uploads 1 frame instead of N−1, so the phone's
upload grows with the group size only in the one-by-one case. On a real phone every frame crosses the Wi-Fi from the
sender, so that difference matters more than on the laptop, where all clients share one machine and there is no Wi-Fi hop.

## Connection checklist before the demo

- Laptop and phones on the **same** Wi-Fi. Campus / guest Wi-Fi often has **client isolation** (devices can't
  reach each other). Use a phone hotspot or your own router for the demo.
- **Firewall:** on Windows, allow Node.js on *Private* networks when asked (or in *Windows Defender Firewall → Allow an app*).
  Mark the Wi-Fi network as *Private*. On macOS, allow incoming connections for `node`.
- Use the address the server prints, with `http://` and `:3000`. Test from one phone before the TA arrives.
- If the port is taken, the server says so; run `PORT=3001 npm start` (Windows PowerShell: `$env:PORT=3001; npm start`).

## Report section draft (bullets, for the 3-page PDF)

- **Network/link layer:** laptop + phones on one Wi-Fi subnet; server binds `0.0.0.0:3000`; prints its LAN IPv4s; phones connect by IP.
- **Connection handling:** one TCP/WebSocket connection per phone; 10 s / 5 s heartbeat detects lost Wi-Fi in ≤ 15 s;
  per-frame `try/catch` isolates failures; `joined`/`left` only on real presence changes.
- **Group chat:** Socket.IO rooms `group:<name>`; four SQLite tables; per-member delivery rows give no loss,
  no duplicates and offline sync in groups; ✓✓ only when every member has it.
- **Scalability:** table above (phones) + `test:scale` table (server alone); one sentence on the trend you measured.

## Questions the TA may ask (know these without notes)

- *Why `0.0.0.0` and not `localhost`?* `localhost` only accepts connections from the laptop itself.
- *What happens if a phone loses Wi-Fi mid-chat?* No FIN arrives; the heartbeat times out (≤ 15 s), the server runs
  `disconnect` with reason `ping timeout`, removes the user, sends `left`. Messages to them wait in SQLite
  (`delivered = 0`) and arrive at their next login.
- *Why would one bad message crash everyone without `try/catch`?* All phones share one Node process; an uncaught
  exception ends the process, so every TCP connection closes.
- *What is a Socket.IO room?* A named set of sockets on the server. `socket.to(room).emit()` sends to all of them
  except the sender. It's server-side only: phones don't know rooms exist.
- *How do you avoid a duplicate group message?* The message `id` is the primary key; a resend is acked but `INSERT OR IGNORE` changes nothing, so it is not forwarded.
- *Why one delivery row per member instead of one `delivered` flag?* Members ack at different times; one flag can't say *who* still needs it.
- *Why save message + delivery rows in a transaction?* If the server crashed between them, a message could exist with no
  delivery rows, and offline members would never get it.
