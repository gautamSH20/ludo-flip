# Ludo Flip

A real-time, two-player online Ludo game (Blue vs Green) with one twist: **Flip**. The player who joins the room can swap which human controls which colour, in the middle of the match, without a single token moving.

- Two players in two different browsers, linked by a 6-character room code
- Server-authoritative: the server rolls the dice, checks every move and owns the clocks
- Fast-paced rules: weighted dice early on, fewer safe squares, extra rolls on 6 / capture / reaching home
- Reconnects after a refresh, pauses when a player drops, and is playable on a phone

## Quick start

```bash
npm install
npm run dev          # game server on :3001, web client on :5173
```

Open http://localhost:5173 in two different browsers (or a normal and a private window).

1. Browser 1: **Create Game**. Copy the code.
2. Browser 2: **Join Game**, enter the code. This player is Player B and gets the **Flip** button.
3. Browser 1: **Start match**.

To play from a phone on the same Wi-Fi, open `http://<your-PC-IP>:5173`. The client finds the server on the same machine automatically (override with `VITE_PROD_URL`).

## How the game plays

| Rule | Behaviour |
| --- | --- |
| Starting | A token leaves its yard only on a 6 |
| Track | One shared 52-square ring. Each colour then turns into its own 5-square home column and a centre finish |
| Finishing | A token needs the exact number to reach the centre. Four tokens home wins |
| Capture | Landing on an opponent on an unsafe square sends it back to its yard. If several are stacked, all are captured. Stacking never protects |
| Safe squares | Only 4: Blue's start, Green's start, and two extra stars |
| Extra roll | On a 6, a capture, or a token reaching home |
| Three 6s in a row | The third roll is discarded and the turn passes |
| No legal move | The turn passes automatically after a short pause (a 6 still gives another roll) |
| Turn timer | 15 seconds to roll, then 15 seconds to pick a token. On timeout the server plays for you. Three timeouts in a row forfeits |

### Flip

- Only Player B can flip. A is never shown the button, and the server rejects it anyway.
- Flip swaps **ownership only**. The blue and green tokens stay exactly where they are; the two humans trade colours.
- The turn belongs to a **colour**, not a person, so a Flip hands the current turn to the other human.
- Allowed whenever the game is idle: no rolled-but-unmoved dice, no animation, not paused. It can be used on the opponent's turn.
- 10-second cooldown, counted by the server from the moment the Flip is accepted. A refresh does not reset it.
- Both screens show a blurred "Flipping sides…" overlay for about 1.5 seconds. While it is up, each player's board turns 180° so the colour they now control is always at their bottom, facing them.

### Fast-paced dice

The server rolls the dice using the match's **active play time** (paused time and the Flip overlay don't count):

| Stage | Six | Each other face |
| --- | --- | --- |
| 0 to 2 min | 40% | 12% |
| 2 to 6 min | 25% | 15% |
| after 6 min | 16.7% | 16.7% |

Both players always get identical odds, every roll is independent of the last, and the header shows the current phase to both players. The numbers live in one place (`shared/src/balance.ts`) and can be overridden at server start:

```bash
LUDO_BALANCE='{"stages":[{"untilMs":120000,"weights":[12,12,12,12,12,40]},{"untilMs":null,"weights":[1,1,1,1,1,1]}]}' npm run start -w server
```

## How it is built

```
shared/   pure TypeScript game rules + shared types   (no network, no UI)
server/   Express + Socket.IO, in-memory rooms, clocks (the referee)
client/   React + Vite + Tailwind, draws state and sends button presses
e2e/      Playwright tests that drive real browsers
```

```
 Browser A (React)                         Node server                          Browser B (React)
 ───────────────                           ───────────                          ───────────────
 click "Roll"  ── roll_dice ─────────────▶ Room.roll() checks turn/lock/pause
                                           rollDie() picks the number
                                           engine.roll() applies the rules
 re-render  ◀───────── room_state ──────── Room broadcasts a fresh view ───────▶ re-render
```

The client never decides anything. It only sends intents (`roll_dice`, `move_token`, `flip_request`…) and redraws whatever the server says is true. Because the rules engine sits in `shared/` with no dependencies, it is unit-tested on its own and the client reuses the same board geometry.

The tests double as living examples of each rule: start with `shared/src/engine.test.ts`. Good files to read first: `shared/src/engine.ts` (the rules), `server/src/room.ts` (a match over time, including Flip), `client/src/useGame.ts` (the client's link to the server).

## Deploying

- **Game server: Render** (web service). `render.yaml` sets it up: build `npm install --include=dev`, start `npm run start -w server`, health check `/health`. Copy its URL, e.g. `https://ludo-flip-server.onrender.com`.
- **Client: Vercel** (static). Import the repo; Set Root Directory to `client` and keep the default Vite build settings. Add the env var `VITE_PROD_URL` = the Render URL (no trailing slash), then deploy. Redeploy after changing it.
- Locally, leave `VITE_PROD_URL` unset: the client uses the server on port 3001.

## Tests

```bash
npm test                          # 63 unit and integration tests (rules, dice, rooms, real sockets)
npx playwright test               # two separate browser contexts: join, flip, cooldown, reconnect, mobile
FULL_GAME=1 npx playwright test e2e/full-game.spec.ts    # a whole match, Brave vs Firefox (needs Brave installed)
npx tsx server/scripts/soak.ts    # two socket bots play a full match with random flips
npx tsx server/scripts/simulate.ts 20000 4    # balance simulator: matches, seconds per roll
npm run typecheck
```

## Known limits

- Rooms live in server memory. Restarting the server ends all games, and there is no database by design.
- One server process only. Scaling to several would need a shared store such as Redis.
- Players are identified by a random token saved in the browser, not by accounts.
- The average match is currently about 10 to 11 minutes at a guessed 4 seconds per roll. Reaching a firm 8 to 10 minutes needs board or rule changes, not just dice weights (see `server/scripts/simulate.ts`).
- Not deployed. It runs locally.
