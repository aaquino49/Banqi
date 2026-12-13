# Banqi

A private two-player browser game with Taiwanese rules. The Node server owns the shuffle and validates every move. Each player sees only revealed pieces and their available actions.

## Run locally

Use Node 24 and run these commands from the project folder.

```sh
npm ci
npm run dev
```

Open [the local game](http://127.0.0.1:3000). Choose **New game**, create a room, then open the invitation in a different browser profile or private window. Tabs in the same profile share the same seat. Local preview links work only on this computer.

Local mode builds once and uses embedded PostgreSQL (PGlite) in the ignored `.local-db` directory. Run one local process at a time. Restart it after server changes. The production service uses the PostgreSQL connection in `DATABASE_URL` and fails startup if that variable is missing.

## Play

To play another opponent while keeping your current game open, choose **My games → New game ↗**, create the room in the new tab, and share its invite link. **My games** lists rooms saved in this browser profile, whose turn it is, and any unread chat dots. Open Chat in a room to clear its dot.

Piece numbers run from Soldier (1) to General (7). Soldiers can capture generals, and cannons can capture any rank by jumping exactly one piece.

The creator flips first. On your turn, flip any hidden piece or select one of your revealed pieces. Dots mark empty destinations and rings mark captures. The rules dialog describes rank exceptions.

- Default rooms use untimed turns, no chains, a draw after 50 consecutive quiet turns, and a draw on the third occurrence of a position with the same side to move.
- With chains enabled, you can capture again with the same piece or end your turn. The optional strict repetition setting blocks any move creating a third occurrence, regardless of which player is chasing.
- Both players must request a rematch. The loser opens next. After a draw, the opening player alternates.
- Share the invite privately. Opening the link previews the invitation. Choose **Join game** in the browser you plan to play in. Return with the same browser profile and site address. Clearing site storage loses your seat.
- If the wrong browser claimed the guest seat, close the game there. Before the guest's first move the host can choose **Reopen seat** once the guest is offline. This clears room chat, keeps the host's opening flip, and lets the guest join using the original link. After the guest plays, their seat stays reserved even when offline.

## Test

```sh
npm run build
npm test
```

Tests cover the rank matrix, movement, draw rules, chains, 10,000 randomized games and a Socket.IO integration game with an application restart against an embedded PostgreSQL database. The integration test needs loopback networking.

## Railway deployment

1. Connect the project repository to a single Railway app service and add PostgreSQL. Set the app's `DATABASE_URL` to a reference to the database service's connection URL.
2. Set `NODE_ENV=production`. Leave `PORT` to Railway. Optionally set `ROOM_IDLE_HOURS` (default 48). Keep one app replica and disable sleeping.
3. Deploy using the included `railway.json`. The server creates its tables at startup and serves the built client and Socket.IO from the same origin. The health check uses `/health`.
4. Generate a public domain for the app service. Test on a desktop and phone over different networks. Redeploy mid-game and verify both seats resume before completing a game and starting a rematch.

The server loads rooms on demand after a restart. The current room and hashed tokens live in `rooms.data`. Completed games are archived in `games` in the same statement that saves the result. Hourly cleanup only removes disconnected idle rooms with no completed games. Treat database contents as private because the full board includes hidden pieces.

The history and replay screens remain future work. There is no account recovery, public lobby, or spectator mode.
