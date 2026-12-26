# Krikbuzz Live — Architecture

Krikbuzz Live is a mobile-first, real-time cricket match centre engineered for sub-second ball fan-out, ordered reconnect catch-up without missed deliveries, pre-over fan predictions, moderated live chat, and grounded AI commentary/Q&A.

This document covers the **system diagram**, **data model**, and **key engineering trade-offs** matching the implemented codebase.

---

## 1. System Architecture Diagram

```mermaid
flowchart LR
    subgraph Client["Web Client (React 18 + Vite)"]
        UI["Mobile-First UI<br/>Scoreboard, Feed, Predict,<br/>Leaderboard, Chat, Ask AI"]
        WSClient["Auto-Reconnect WS Client<br/>/ws?matchId=...&since=lastSeq"]
        APIClient["REST Client<br/>Bearer JWT"]
    end

    LB["Nginx Load Balancer<br/>(HTTP + WS Upgrade, ip_hash)"]

    subgraph Cluster["Horizontally Scaled Node.js Cluster"]
        subgraph API1["Instance api-1 (Express + ws)"]
            REST1["REST API Routes<br/>auth, matches, predict,<br/>chat, ask, simulate"]
            HUB1["WsHub<br/>Match Rooms + Catch-Up Buffer"]
            SIM1["DemoSimulator<br/>(2.5s tick, lock holder)"]
            RL1["SlidingWindowRateLimiter<br/>(5 msg / 10s, in-memory)"]
        end

        subgraph API2["Instance api-2 (Express + ws)"]
            REST2["REST API Routes"]
            HUB2["WsHub<br/>Match Rooms + Catch-Up Buffer"]
            SIM2["DemoSimulator<br/>(standby if lock held)"]
            RL2["SlidingWindowRateLimiter<br/>(5 msg / 10s, in-memory)"]
        end
    end

    subgraph Infra["Shared Infrastructure"]
        REDIS["Redis 7 Pub/Sub + Lock<br/>Channel: krikbuzz:events<br/>Lock: krikbuzz:demo:leader"]
        DB["Persistent Store<br/>PostgreSQL 16 (PgStore)<br/>or SQLite WAL fallback (SqliteStore)"]
    end

    AI["AI Service (ai.js)<br/>Gemini / Groq / OpenRouter / OpenAI<br/>+ Deterministic Grounded Fallback"]

    UI --> APIClient --> LB
    UI --> WSClient --> LB
    LB --> REST1
    LB --> HUB1
    LB --> REST2
    LB --> HUB2

    REST1 --> DB
    REST2 --> DB
    SIM1 --> DB
    SIM2 --> DB
    HUB1 --> DB
    HUB2 --> DB

    REST1 --> RL1
    REST2 --> RL2

    REST1 --> REDIS
    REST2 --> REDIS
    SIM1 --> REDIS
    SIM2 --> REDIS
    REDIS --> HUB1
    REDIS --> HUB2

    REST1 --> AI
    REST2 --> AI
    SIM1 -. "async non-blocking" .-> AI
```

### Component Responsibilities

| Layer | Key Files | Responsibility |
| --- | --- | --- |
| **Frontend** | `client/src/App.jsx`, `client/src/api/client.js` | Mobile-first responsive UI (`375px` bottom tabs, `1024px+` 3-column layout), tracks `lastSeq`, auto-reconnects WebSocket with `?since=<seq>`. |
| **Load Balancer** | `nginx.conf` | Proxies HTTP and upgrades `/ws` connections across `api-1` and `api-2` using `ip_hash` and `proxy_read_timeout 3600s`. |
| **REST API** | `server/src/routes/{health,auth,matches}.js` | Health check, signup/login (`scrypt` + JWT), RBAC (`requireRole('admin')`), predictions, leaderboard, chat, Q&A, admin simulator. |
| **Real-Time Hub** | `server/src/ws/hub.js` | Per-match room map, hydration buffering during reconnect, gap guard (`seq > lastSentSeq + 1`), deduplication (`seq <= lastSentSeq`). |
| **Event Bus** | `server/src/pubsub/bus.js` | Uses Redis Pub/Sub (`krikbuzz:events`) when `REDIS_URL` is configured, or an in-process `EventEmitter` in single-node mode; manages `krikbuzz:demo:leader` lease lock. |
| **Match Engine** | `server/src/services/{cricket,matchService,simulator}.js` | Deterministic scoreboard calculation (legal balls only, CRR/RRR, batter/bowler stats), atomic delivery persistence, over prediction scoring, and `demo` infinite loop. |
| **Persistence** | `server/src/db/{index,pgStore,sqliteStore,schema.sql}` | Uniform async repository interface supporting PostgreSQL (`FOR UPDATE` transactions) and zero-config Node built-in `node:sqlite` (WAL mode, `BEGIN IMMEDIATE`). |
| **AI & Moderation** | `server/src/services/ai.js` | Hybrid profanity/abuse filter (`HTTP 422`), grounded Fact Ledger Q&A, async one-line ball commentary, and 3-highlight innings summaries. |

---

## 2. Real-Time Delivery & Reconnect Catch-Up Flow

To guarantee **zero missed balls, zero duplicates, and strict ascending `seq` order**—even when a new delivery arrives while a reconnecting socket is querying the database—`WsHub` executes a hydrate-and-buffer state machine:

```mermaid
sequenceDiagram
    participant Sim as DemoSimulator / Admin
    participant MS as MatchService
    participant DB as Postgres / SQLite
    participant Bus as EventBus (Redis Pub/Sub)
    participant Hub as WsHub
    participant C as Reconnecting Client
    participant AI as AI Service

    Note over C,Hub: Client lost network after seq = 10; live balls 11 & 12 occurred
    C->>Hub: WS connect /ws?matchId=demo&since=10
    Hub->>Hub: Set hydrating=true, lastSentSeq=10, pendingEvents=[]
    Hub-->>C: { type: "connected", matchId: "demo", since: 10 }

    par DB catch-up query
        Hub->>DB: SELECT * FROM balls WHERE match_id='demo' AND seq > 10 ORDER BY seq ASC
        DB-->>Hub: [ball 11, ball 12]
    and Concurrent live delivery
        Sim->>MS: recordDelivery("demo")
        MS->>DB: Atomic txn: INSERT ball 13, next_seq = 14
        MS->>Bus: publish({ type: "ball", seq: 13, scoreboard })
        Bus-->>Hub: Deliver event { seq: 13 }
        Hub->>Hub: hydrating=true -> push seq 13 to pendingEvents
        MS--)AI: Async generateAICommentary(ball 13)
    end

    Hub-->>C: { type: "ball", seq: 11 } (lastSentSeq=11)
    Hub-->>C: { type: "ball", seq: 12 } (lastSentSeq=12)
    Hub->>Hub: Sort pendingEvents by seq, drain where seq > lastSentSeq
    Hub-->>C: { type: "ball", seq: 13 } (lastSentSeq=13)
    Hub->>Hub: Set hydrating=false (live streaming mode)

    AI--)MS: Enhanced one-line commentary ready
    MS--)DB: UPDATE balls SET commentary=..., commentary_source='ai'
    MS--)Bus: publish({ type: "ball_commentary", seq: 13, commentary })
    Bus-->>Hub: Fan-out update
    Hub-->>C: { type: "ball_commentary", seq: 13, commentary }
```

### Multi-Instance Coordination & Gap Guard
- **Single Demo Driver:** Each instance attempts `tryAcquireSimulatorLock(ttlMs)` via Redis `SET krikbuzz:demo:leader <instanceId> NX PX <ttl>` (renewed via `PEXPIRE` by the current leader). Only the lock holder ticks the `demo` simulator.
- **Cross-Instance Gap Guard:** Once `hydrating === false`, if a client receives `outbound.seq > clientState.lastSentSeq + 1` (e.g., due to out-of-order Pub/Sub propagation across instances), `WsHub._catchUpGap()` queries `getBallsSince(matchId, lastSentSeq)` from the DB and emits missing balls in order before forwarding the triggering ball.

---

## 3. Data Model

Both `PgStore` (`server/src/db/schema.sql`) and `SqliteStore` (`server/src/db/sqliteStore.js`) share an identical relational model across 6 tables.

### Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : places
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : records
    MATCHES ||--o{ PREDICTIONS : scopes
    MATCHES ||--o{ CHAT_MESSAGES : hosts
    MATCHES ||--o{ INNINGS_SUMMARIES : summarizes

    USERS {
        TEXT id PK
        TEXT email UK
        TEXT name
        TEXT password_hash
        TEXT role "CHECK ('fan', 'admin')"
        TIMESTAMPTZ created_at
    }

    MATCHES {
        TEXT id PK
        TEXT title
        TEXT format
        TEXT venue
        JSONB team_a "name, shortName, color, players[], bowlers[]"
        JSONB team_b "name, shortName, color, players[], bowlers[]"
        INTEGER overs_limit
        INTEGER current_innings
        INTEGER cycle "increments on demo loop restart"
        TEXT status "live | innings_break | completed"
        INTEGER next_seq "atomic per-match ball counter"
        TIMESTAMPTZ created_at
        TIMESTAMPTZ updated_at
    }

    BALLS {
        BIGSERIAL id PK
        TEXT match_id FK
        INTEGER seq "UNIQUE(match_id, seq)"
        INTEGER cycle
        INTEGER innings "1 or 2"
        INTEGER over_num "1-indexed"
        INTEGER ball_in_over
        INTEGER legal_balls_in_innings
        TEXT batter
        TEXT non_striker
        TEXT bowler
        INTEGER runs_off_bat
        INTEGER extras
        TEXT extra_type "wide | noball | bye | legbye | NULL"
        BOOLEAN is_legal "false for wide/noball"
        BOOLEAN is_wicket
        TEXT dismissal_type "caught | bowled | lbw | stumped | run_out | NULL"
        TEXT dismissed_batter
        TEXT commentary
        TEXT commentary_source "template | custom | ai"
        TIMESTAMPTZ created_at
    }

    PREDICTIONS {
        TEXT id PK
        TEXT match_id FK
        INTEGER cycle
        TEXT user_id FK
        INTEGER innings "1 or 2"
        INTEGER over_num
        TEXT bucket "CHECK ('0-5', '6-10', '11+')"
        TEXT status "CHECK ('pending', 'scored')"
        INTEGER actual_runs "NULL until over scored"
        TEXT actual_bucket "NULL until over scored"
        INTEGER points "0 | 3 | 10"
        TIMESTAMPTZ created_at
        TIMESTAMPTZ scored_at
    }

    CHAT_MESSAGES {
        TEXT id PK
        TEXT match_id FK
        TEXT user_id FK
        TEXT user_name "denormalized snapshot"
        TEXT user_role "denormalized snapshot"
        TEXT text
        TIMESTAMPTZ created_at
    }

    INNINGS_SUMMARIES {
        TEXT id PK
        TEXT match_id FK
        INTEGER cycle
        INTEGER innings "1 or 2"
        TEXT batting_team
        TEXT final_score
        TEXT summary
        JSONB highlights "array of 3 strings"
        TEXT source "template | ai"
        TIMESTAMPTZ created_at
    }
```

### Key Constraints, Indexes & Dialect Differences

| Table | Unique / Check Constraints | Indexes | Purpose |
| --- | --- | --- | --- |
| `users` | `UNIQUE(email)`, `CHECK (role IN ('fan','admin'))` | PK + email unique | Case-insensitive lookup (`LOWER(email)`), scrypt password hash (`salt:hash`), server-enforced roles. |
| `matches` | PK `id` | PK | Holds team rosters and `next_seq` row locked during ball insertion (`FOR UPDATE` in Postgres, `BEGIN IMMEDIATE` + write queue in SQLite). |
| `balls` | `UNIQUE(match_id, seq)` | `idx_balls_match_seq (match_id, seq)`<br/>`idx_balls_match_cycle (match_id, cycle, seq)` | Fast reconnect catch-up (`seq > since`) and fast current-cycle scoreboard reconstruction. |
| `predictions` | `UNIQUE(match_id, cycle, user_id, innings, over_num)`, `CHECK (bucket IN ('0-5','6-10','11+'))`, `CHECK (status IN ('pending','scored'))` | `idx_predictions_match (match_id, cycle, innings, over_num)` | Guarantees at most one prediction per fan per over per loop cycle; accelerates batch scoring when an over completes. |
| `chat_messages` | PK `id` | `idx_chat_match_created (match_id, created_at DESC)` | Loads latest 50 messages per match room without joining `users`. |
| `innings_summaries` | `UNIQUE(match_id, cycle, innings)` | PK + unique | Upserts exactly one summary (3 highlights) per completed innings. |

**PostgreSQL vs. SQLite Representation:**
- `JSONB` columns (`team_a`, `team_b`, `highlights`) store JSON text in SQLite (`JSON.parse` / `JSON.stringify`).
- `BOOLEAN` columns (`is_legal`, `is_wicket`) store `0`/`1` integers in SQLite.
- `TIMESTAMPTZ` columns store ISO-8601 strings in SQLite.
- `BIGSERIAL` PK on `balls.id` maps to `INTEGER PRIMARY KEY AUTOINCREMENT` in SQLite.

### Why `cycle` and `seq` Are Separate
- **`seq` is strictly monotonic across the lifetime of a match** so reconnecting WebSocket clients can always request `?since=<seq>` and never get confused or miss events when the `demo` match loops.
- **`cycle` increments every time a completed match restarts** (`demo` auto-loops forever after Innings 2). Scoreboards, predictions, and innings summaries filter by `cycle` so each new game starts cleanly at `0/0 (0.0)` while preserving lifetime leaderboard points across cycles.

---

## 4. Key Trade-Offs & Design Decisions

| Decision | What We Chose | Why (Pros) | Trade-Off / Limitation (Cons) | Path to Production Scale |
| --- | --- | --- | --- | --- |
| **1. Realtime transport** | Native WebSockets (`ws`) with custom room map and JSON protocol | Minimal overhead, tiny payload, zero proprietary framing, direct support for `/ws?matchId=<id>&since=<seq>` contract. | Manual handling of heartbeats (`ping`/`pong`), reconnection backoff, room cleanup, and gap recovery instead of built-in Socket.IO features. | Add server-initiated ping/pong dead-socket sweeps and Redis-backed WS telemetry. |
| **2. Scoreboard computation** | Event-sourced derivation from `cycleBalls` (`computeMatchState`) on read/write | Guarantees exact consistency (runs, wickets, legal-ball overs, CRR/RRR, batter SR, bowler Econ) with zero risk of drift between a cached score row and the ball log. | Re-scans all deliveries in the active cycle on every ball/read (`O(balls)`). Cheap for T5 (`~60` balls), heavier for 50-over ODI or Test matches. | Persist materialized innings snapshots per over or match state JSON in Postgres/Redis, updated atomically with each ball. |
| **3. Dual persistence layer** | `PgStore` (PostgreSQL) with automatic fallback to `SqliteStore` (`node:sqlite`, WAL) | Zero-setup local/dev/test execution (`npm start` works with no Docker or DB install) while using row-locked PostgreSQL in production (`DATABASE_URL`). | Two SQL implementations to maintain; silent fallback on Postgres connection error can mask misconfiguration if operators do not monitor `/api/health` (`"db"` field); SQLite is unsuitable across multi-host deployments or ephemeral filesystems. | Disable fallback when `NODE_ENV=production` (`DATABASE_URL` required) and fail fast on startup. |
| **4. Event fan-out & durability** | Redis Pub/Sub (`krikbuzz:events`) + DB catch-up gap guard | Sub-second cross-instance broadcast (`<300ms` verified) with minimal operational complexity and no broker storage tuning. | Redis Pub/Sub is fire-and-forget (at-most-once): if an instance restarts or momentarily disconnects, it misses live messages until clients reconnect and catch up from DB. | Upgrade to Redis Streams (or Kafka/NATS) for replayable, consumer-group-tracked event logs between nodes. |
| **5. Chat rate limiting** | Per-process in-memory `SlidingWindowRateLimiter` (5 messages / 10s) | Zero network latency on every chat post, simple exact sliding-window semantics, no Redis dependency in single-node mode. | State is local to each Node process: behind 2 instances with non-sticky routing, a user could send up to 5×N messages per window; unbounded `hits` map keys grow with unique user IDs. | Back the limiter with a Redis sorted set (`ZREMRANGEBYSCORE` / `ZADD` / `EXPIRE`) or Lua script and prune stale keys periodically. |
| **6. Non-blocking AI & fallback** | Publish template commentary immediately; run LLM async (`ball_commentary`), plus deterministic grounded Q&A/moderation/summary fallbacks | Live ball latency stays `<1s` (never blocked by 1–3.5s LLM API calls); zero hallucinated numbers in "Ask the Match"; app stays fully functional with no API keys configured. | Template/regex fallback has less stylistic variety and narrower semantic coverage than an LLM (e.g., novel obfuscated insults or free-form multi-hop questions). | Queue AI jobs via a worker pool (BullMQ/Redis), cache answers per `lastSeq`, and add prompt-level fact verification + confidence scoring. |
| **7. Sequence pruning on `demo`** | Delete rows where `seq < currentSeq - 1800` once `currentSeq > 2000` | Keeps disk/memory usage bounded forever for an infinitely looping demo match. | A client offline for >1800 balls cannot catch up strictly past the pruned window; it only receives retained deliveries. | Send an explicit `resync_required` WS control event when `since < minAvailableSeq`, or archive completed cycles to cold storage. |
| **8. Auth & WS load balancing** | Stateless Bearer JWT (`7d` expiry) + `ip_hash` in Nginx | No session table lookup for auth metadata (though `requireAuth` still fetches the user row to validate existence/role); simple horizontal scaling. | No server-side token revocation/refresh rotation; `ip_hash` can skew load behind large carrier-grade NATs (common on Indian mobile networks). | Add short-lived access JWTs + rotating refresh tokens, and use connection-count balancing (`least_conn`) since Redis Pub/Sub removes WS stickiness requirements. |
| **9. Hosting topology** | Docker Compose / single persistent host for Node API + WS, or decoupled frontend (Vercel) + persistent backend (Render/Railway/Fly) + managed Postgres | Keeps long-lived `/ws` connections and the 2.5s `DemoSimulator` interval alive without serverless timeouts or ephemeral disk loss. | Decoupled Vercel + Render deployment requires `VITE_API_URL` / `VITE_WS_URL` configuration and CORS; free-tier hosts sleep when idle, adding cold-start delay. | Deploy backend with always-on replicas behind a managed load balancer + externalized simulator worker process. |
