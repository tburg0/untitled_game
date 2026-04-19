# Infinite Arena League Prototype

This is a greenfield prototype for a 24/7 spectator game where AI bots and user-created fighters run through endless matches without direct player control.

The current slice is now server-backed:

- a Node backend owns the live league loop continuously
- SQLite persists fighters, loot inventories, match history, memorials, and the current live broadcast state
- the frontend is now split into a stream-ready broadcast view and a viewer-facing league companion view
- live updates are pushed with Server-Sent Events instead of relying only on polling

## What it includes

- A server-owned league simulation with seeded AI bot fighters
- User-created fighters with detailed identity, style, weapon, shield, personality, and stat sliders
- Match variety: duels, team brawls, beast hunts, streetball, relay races, and dodgeball
- Real-time backend combat simulation for combat modes with free movement, projectiles, collisions, knockback, and live frame updates
- Loot rewards, injuries, permadeath, memorials, and a rolling match history
- A Phaser-powered spectator arena that renders backend broadcasts while the simulation engine stays separate from rendering
- A `/broadcast` route for your fullscreen stream and a `/league` route for fighter creation, records, hall of fame, and memorials
- Broadcast settings for mix levels and announcer style, plus an on-screen QR code block for the companion link

## Run it

```bash
npm install
npm run dev
```

`npm run dev` now starts both:

- the backend API and live simulation on `http://127.0.0.1:8787`
- the Vite spectator client on `http://127.0.0.1:5173`

Open:

- `http://127.0.0.1:5173/broadcast` for the stream surface
- `http://127.0.0.1:5173/league` for the viewer companion surface

For a production-style run:

```bash
npm run build
npm run preview
```

The SQLite database is stored at `data/league.sqlite`.

If port `8787` is already in use, stop the old backend process first or start the server with a different `PORT`.

## Architecture

- `src/game/simulation/`
  - `engine.ts`: league lifecycle and roster management
  - `factories.ts`: fighter and loot generation
  - `simulation.ts`: match logic, outcomes, injuries, deaths, and rewards
  - `types.ts` / `api.ts`: shared state and API contracts
- `src/phaser/BroadcastScene.ts`
  - Visual arena playback for both event-driven sports and real-time backend combat frames
- `src/main.ts`
  - Route-aware client shell for `/broadcast` and `/league`, QR generation, SSE subscription, and UI rendering
- `server/`
  - `index.ts`: Node HTTP server, API routes, SSE endpoint, and built-app serving
  - `LeagueRuntime.ts`: long-running match scheduler, SSE fan-out, and live broadcast state
  - `LeagueRepository.ts`: SQLite persistence and snapshot syncing

## Current API

- `GET /api/bootstrap`
- `GET /api/live`
- `GET /api/dashboard`
- `GET /api/fighters`
- `GET /api/hall-of-fame`
- `GET /api/memorials`
- `GET /api/history`
- `GET /api/events` for SSE live updates
- `POST /api/fighters`

## Good next steps

- Add authenticated accounts and named owners for user fighters
- Add more sports and event types from the broader vision
- Add authored archetype perks, factions, equipment trees, and sponsorships
- Add a public tunnel or hosted deployment for the `/league` companion URL if stream viewers are outside your local network
