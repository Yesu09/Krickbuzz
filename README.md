# Krikbuzz Live

Real-time mobile-first cricket match centre featuring sub-second WebSocket fan-out, reconnect catch-up (`?since=<seq>`), over run predictions & leaderboard, AI-moderated & rate-limited fan chat, grounded "Ask the Match" Q&A, non-blocking AI ball commentary, AI innings summaries (3 highlights), and multi-instance Redis Pub/Sub horizontal scaling.

## Quick Start (Zero External Services Required)

Requires **Node.js 22+** (built-in SQLite persistence works out of the box when `DATABASE_URL` is omitted).

```bash
npm run install:all
npm run build
npm start
```

Open `http://localhost:3000`.

### Seeded Accounts
- **Fan**: `fan@krikbuzz.live` / `Fan@12345`
- **Admin**: `admin@krikbuzz.live` / `Admin@12345`

## Production Stack (PostgreSQL + Redis + 2 Scaled API/WS Instances + Nginx)

```bash
docker compose up --build
```

Open `http://localhost:8080`.

## Running Automated Tests

```bash
npm test
npm run test:cluster
```

## Required API & WebSocket Contract

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Health check returning `{ "status": "ok" }` |
| `POST /api/auth/signup` | Fan registration (`role` forced to `fan`) |
| `POST /api/auth/login` | Login returning `{ token, user }` |
| `GET /api/matches` | List matches (`demo` always live) |
| `GET /api/matches/:id/balls?since=<seq>` | Missed balls strictly after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Catch-up missed balls then live `"type": "ball"` stream |
| `POST /api/matches/:id/predictions` | Predict `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET /api/matches/:id/leaderboard` | Ranked fan points leaderboard |
| `POST /api/matches/:id/chat` | Fan chat (5 msg / 10s rate limit, HTTP 422 AI moderation) |
| `POST /api/matches/:id/ask` | Grounded match Q&A (`{ "answer": "..." }`) |
| `POST /api/matches/:id/simulate` | Admin-only ball simulator |
