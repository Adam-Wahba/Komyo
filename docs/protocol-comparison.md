# WebSocket vs HTTP polling: measurements (Haya)

**Setup:** server on my laptop, two Chrome windows (haya, testuser), packet loss 0%,
polling every 1 s. Data numbers come from the live stats page (`/stats.html`),
delay numbers from tapping each sent message in the chat.

## A. Data used while idle (nobody chatting)

| | WebSocket | Polling |
|---|---|---|
| Data / s (readings) | 0 B · 0 B · 0 B | 1.4 KB · 1.1 KB · 959 B · 639 B |
| HTTP requests / s | – | 1.8 · 1.4 · 1.2 · 0.8 |
| Data per empty poll | – | **≈ 800 B** |
| Idle cost per user | **≈ 0 B/s** | **≈ 800 B/s (≈ 2.9 MB/hour)** |

- WebSocket sends nothing until there is a real message.
- Polling asks "anything new?" every second anyway. Each empty poll costs ≈ 800 B,
  almost all HTTP headers (≈ 620 B request + ≈ 180 B answer).
- Requests/s varies because Chrome slows down hidden windows, but data ÷ requests is
  always ≈ 800 B.

## B. Delay (10 messages each, all on the first try)

| | WebSocket | Polling |
|---|---|---|
| Server ack (✓), average | **6.9 ms** (4–20) | **361 ms** (172–640) |
| Delivered (✓✓), average | **13.1 ms** (10–26) | **1174 ms** (622–1445) |

- WebSocket: the server pushes immediately. (Message 1 was slower: first after connecting.)
- Polling: every step waits for the next poll (0–1 s). "Delivered" came either
  ≈ 1 s after the ack (8 of 10) or together with it in the same poll (2 of 10).

Raw (ack/delivered, ms):
WebSocket 20/26 · 5/11 · 5/10 · 7/11 · 4/11 · 6/13 · 5/12 · 7/14 · 5/11 · 5/12
Polling 262/1279 · 619/622 · 399/1417 · 640/645 · 231/1244 · 172/1190 · 173/1185 · 355/1369 · 326/1344 · 431/1445

## C. Data per chat message

| | WebSocket | Polling |
|---|---|---|
| Messages sent | 11 | 10 |
| Data used (in + out) | 6.7 KB | 32.5 KB (39 HTTP requests) |
| **Per message** | **≈ 0.6 KB** | **≈ 3.3 KB** |

- Same JSON frames in both (msg, ack, seen…), but polling wraps every send and every
  poll in an HTTP request with full headers. The polling number includes the polls made
  while waiting for the replies, which is part of polling's real cost.

## Conclusion

| | WebSocket | Polling (1 s) |
|---|---|---|
| Delay (delivered) | ≈ 13 ms | ≈ 1.2 s (≈ 90× slower) |
| Data per message | ≈ 0.6 KB | ≈ 3.3 KB (≈ 5× more) |
| Data while idle | ≈ 0 | ≈ 800 B/s per user |

WebSocket is faster and uses far less data, because it keeps one open connection and
only sends real messages. Polling is simpler and works with plain HTTP, but its delay
depends on the polling interval and it wastes data on empty requests, growing with
time and number of users, not with number of messages.