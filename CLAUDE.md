# Chameleon: notes for working in this repo

See README.md for what the game is, the commands and the architecture. This file covers what's easy to get wrong.

## Stack
React 19 + Vite 7 SPA, Cloudflare Worker + one `GameRoom` Durable Object per room (`worker/`), and shared pure rules in `shared/game.js`. No database, no auth provider. Supabase was removed in Dec 2026. Its history is in git if needed.

## Invariants
- **Secrets stay on the server.** `GameRoom.viewFor()` is the only place player-visible state is built. Never add the secret word, square or `chameleonId` to a view before the phase allows it (`guess` reveals `chameleonId`; `results` reveals everything). `test/server.test.mjs` asserts this.
- **No tells in the UI.** During a round, screens must look the same for every role. The board has no highlight, `PeekCard` has the same size and colours for both roles, there's no role-specific copy outside the held card, and no sound on peek.
- **Rules live in `shared/game.js`** and are used by both the Durable Object and pass-and-play. Change the rules there, not in components.
- **Free tier.** Keep the DO SQLite-backed, keep WebSocket Hibernation (`ctx.acceptWebSocket`), don't add per-message timers or a `setAlarm` on every action, and don't route static assets through the Worker.
- Every DO mutation path ends in `commit()` (persist, then alarm, then broadcast). State is reloaded from storage in the constructor after hibernation, so anything kept only in memory is lost.

## Protocol (client → room)
`hello {token,name}`, `settings {settings}`, `start`, `startVoting`, `vote {targetId}`, `endVoting`, `guess {row,col}`, `skipGuess`, `toLobby`, `kick {playerId}`, `leave`. Any action may carry a number `n`; the room answers `ack {n}` once it has applied or refused it, and the client resends unacknowledged actions after a reconnect if the phase and round are unchanged (so actions must stay idempotent within a phase). The UI leaves over HTTP (`POST /api/rooms/:code/leave {token}`) so it works without a socket.
Room → client: `state` (personalised), `error`, `notice`, `ack`, plus the terminal messages `join_error | fatal | kicked {banned} | left`. Tokens of players who left or were removed are remembered in `room.gone`; a kick outside a round bans the token.
Phases: `lobby → clues → voting → (guess) → results → clues…`. Joining is only allowed in `lobby`/`results`.
"Connected" means an open socket that pinged within `STALE_MS`. Others may only act for an offline host/Chameleon after `OFFLINE_GRACE_MS` (`isAway()`); the client mirrors this from `players[].offlineAt`.

## Testing
`npm run dev` must be running for `npm run test:server`. Playwright starts it itself. Name inputs cap at 20 characters (`NAME_MAX`), so keep test names short.
