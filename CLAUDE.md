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
`hello {token,name}`, `settings {settings}`, `start`, `startVoting`, `vote {targetId}`, `endVoting`, `guess {row,col}`, `skipGuess`, `toLobby`, `kick {playerId}`, `leave`.
Room → client: `state` (personalised), `error`, `notice`, plus the terminal messages `join_error | fatal | kicked | left`.
Phases: `lobby → clues → voting → (guess) → results → clues…`. Joining is only allowed in `lobby`/`results`.

## Testing
`npm run dev` must be running for `npm run test:server`. Playwright starts it itself. Name inputs cap at 20 characters (`NAME_MAX`), so keep test names short.
