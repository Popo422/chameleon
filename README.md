# Chameleon

A party game for 3–8 players. Everyone gets the secret word from a 4×4 topic board except one player, the Chameleon. Each player gives a one-word clue, then the group votes. If the Chameleon is singled out, they get one guess at the word to escape.

Two ways to play:

- **Pass & Play.** One phone passed around the table. Players hold the chameleon to peek at their card.
- **Online.** Everyone uses their own phone and joins with a 4-letter room code or an invite link. This works whether you're in the same room or not.

Runs entirely on Cloudflare: the React SPA is served by Workers Static Assets, and each room is a Durable Object over WebSockets. It fits in the Workers Free plan.

## Develop

```bash
npm install
npm run dev        # http://localhost:5180 (SPA + Worker + Durable Objects, one process)
```

`vite dev` runs the Worker and Durable Object locally in `workerd` via `@cloudflare/vite-plugin`. The dev server listens on your LAN too, so phones on the same Wi-Fi can open `http://<your-pc-ip>:5180` to test multiplayer for real.

## Test

```bash
npm run lint
npm test               # game rules (node:test)
npm run test:server    # protocol test against the running dev server's Durable Object
npm run test:e2e       # Playwright: full online + pass-and-play games, multi-size screenshots
```

## Deploy

```bash
npx wrangler login     # once
npm run deploy         # vite build && wrangler deploy
```

## Architecture

```
shared/game.js      Pure rules: dealing, voting tally, scoring, settings. Used by both modes.
shared/topics.json  English + Filipino topic boards (each 4×4)
worker/index.js     Worker: POST /api/rooms, GET /api/rooms/:code, POST /api/rooms/:code/leave, /api/rooms/:code/ws
worker/room.js      GameRoom Durable Object: authoritative room state, one per room code
src/                React app (screens/online, screens/local, components)
```

**The server is authoritative and keeps secrets.** Clients send intents (`vote`, `guess`, …). The room validates them, saves its state, and pushes each player a view of only what they're allowed to see. The Chameleon never receives the word or its square, and nobody learns who the Chameleon is until they're caught.

**No accounts.** On joining, each device gets a random per-room token stored in `localStorage`. Reconnecting or refreshing with that token gets you your same seat back.

**Host resilience.** If the host stays disconnected for more than a minute, any connected player can use the host controls, so a room never gets stuck. A brief drop (switching apps, a tunnel) costs nobody anything.

**Flaky connections.** The client pings the room and reconnects by itself when the socket goes quiet, the tab comes back into view or the network returns. Taps made while offline are sent after reconnecting, unless the game has moved on in the meantime.

**No tells.** Every player's screen looks the same during a round. The board has no highlight, the card stays hidden until you hold the chameleon, and the Chameleon's card uses the same layout and colours as everyone else's. Nothing plays a sound when you peek. "Cards show: Square only" mode makes everyone look up their word on the board, the same way the Chameleon has to scan it.

### Free-plan notes

- The Durable Object is SQLite-backed (`new_sqlite_classes`), which the Free plan requires.
- WebSocket Hibernation is used, so idle rooms are evicted from memory and don't use compute time. Client keep-alive pings get an automatic reply without waking the object.
- One small storage write per game action. Alarms (vote timer + idle cleanup) are only re-armed when needed.
- Rooms delete themselves as soon as the last player leaves, after 15 minutes with nobody connected in the lobby (60 minutes mid-game), or after 6 hours with no activity.
- Only `/api/*` reaches the Worker. Page and asset loads are served as static assets and don't count as Worker requests.
