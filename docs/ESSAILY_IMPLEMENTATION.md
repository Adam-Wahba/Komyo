# Essaily's project scope

This file tracks Essaily's items. `Work_Division.pdf` lists them under Malak, but Essaily and Malak swapped roles. The project description supplies the shared acceptance criteria: clients connect over the local network, messages are not lost or duplicated, reconnecting clients receive missed messages without a refresh, and the code is documented.

## Small implementation tasks

1. **Agree on account/message fields:** use the shared JSON envelope; identify an account with `from` and `password`, and a private message with `id`, `from`, `to`, `text`, and `time`.
2. **Create SQLite storage:** add account and message tables, uniqueness for usernames/message IDs, and an index for undelivered messages.
3. **Register accounts:** validate usernames/passwords and store a salted password hash.
4. **Authenticate logins:** reject invalid credentials and bind the account identity to that socket.
5. **Persist private messages:** save before acknowledging; treat duplicate IDs as safe retries.
6. **Load account history:** return saved messages at login and split them into per-person conversation logs in the client.
7. **Deliver offline messages:** send unacknowledged messages after login and mark each delivered only after its recipient acknowledges it.
8. **Build the phone account/chat flow:** registration, login, conversation selection, history display, and message composition.
9. **Measure the assigned network condition:** compare message delay near and far from the Wi-Fi router using the same devices and setup.
10. **Write the report section:** describe account storage and the reconnect flow, then add measured near/far results.

## Near-vs-far measurement to complete

Use the same two phones, server laptop, Wi-Fi network, message text, and number of samples in both conditions. Keep the receiver stationary and move the sender between a near-router position and a far-router position. Send at least 30 messages per position, recording the sender timestamp and receiver arrival timestamp for each message. Synchronize the phone clocks before collecting one-way delay samples. Calculate average and median delay for each position and report the difference. Repeat the run if unrelated traffic or a reconnect interrupts it.

| Position | Samples | Average delay (ms) | Median delay (ms) |
|---|---:|---:|---:|
| Near router | — | — | — |
| Far from router | — | — | — |

Do not fill these cells with estimates; they need measurements from the actual phones and network.

## Report section draft

- **Accounts and database:** users register with a unique username and password. The server stores a salted scrypt hash in SQLite. Each private message is saved with its shared message ID, sender, recipient, text, timestamp, and delivery state.
- **History and offline sync:** on login, the client receives its saved private message history and rebuilds separate conversation logs. Messages without a recipient acknowledgement remain pending in SQLite. On reconnect, the server sends them automatically; the client deduplicates by ID and acknowledges receipt.
- **Near/far evaluation:** describe the same-device test setup and include the measured sample count, average, and median for each position. State the observed difference without claiming the router distance was the only possible source of variation.

## Run the account and history work

Use Node.js 22.5 or newer, install the repository dependencies, then run `node server/server.js`. The database defaults to `server/komyo.sqlite`; set `KOMYO_DATABASE` to choose another file. Open the server laptop's address from the phones on the same Wi-Fi.
