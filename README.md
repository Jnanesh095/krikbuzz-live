# Krikbuzz Live

An independent, simulated cricket match centre. React + Vite, Tailwind CSS, Express, MongoDB, native `ws`, JWT, bcrypt and Gemini. No live sports data provider is required: the always-live `demo` match produces its own deliveries.

## Quick start (Windows PowerShell)

Install Node.js 22+ and MongoDB Community Server (or use an Atlas URI). Open a terminal in this folder.

```powershell
npm ci
Copy-Item .env.example .env
notepad .env
npm run dev
```

Set a strong unique JWT_SECRET (32+ characters). For real AI, put your own Gemini API key in GEMINI_API_KEY; it belongs **only** in the root .env. Set ADMIN_EMAIL and ADMIN_PASSWORD before starting if you want an admin account. Default MongoDB is mongodb://127.0.0.1:27017/krikbuzz; if using Atlas, set your database and network access first.

Open http://localhost:5173. Express runs on http://localhost:4000. The Vite proxy handles REST and WebSockets with the same origin.

On macOS/Linux use `cp .env.example .env` instead.

### Fast tryout without MongoDB
Change STORE_MODE=memory in .env. The app works with temporary in-memory storage, but all data disappears on restart. This mode is disabled in production. The test suite also uses the memory adapter by default. Switch to Mongo before evaluating persistence.

### Single-container production-style frontend
```bash
npm ci
npm run build
npm start
```
Open http://localhost:4000. Express serves the generated React assets. Use a production secret, MongoDB and Gemini credentials. The Docker image performs this build automatically.

### Docker Compose (MongoDB + app)
Copy .env.example to .env and edit secrets as above, then:
```bash
docker compose up --build
```
Open http://localhost:4000. MongoDB is internal to Compose, persisted in a named volume. Stop with `docker compose down` (does not delete the volume); `down -v` deletes demo data. Local Compose is not a hardened internet-facing database configuration.

## Feature map

| Requirement | Implementation |
|---|---|
| M1 | bcrypt credentials, JWT Bearer auth; admin created only by trusted environment bootstrap; signup always fan |
| M2 | Every delivery persisted, monotonically increasing seq, accurate legal balls, extras, wickets, overs and run rate |
| M3 | Immediate native WS fan-out, ordered replay from last sequence, client reconnect/backoff and gap detection |
| M4 | Open next over, unique fan/innings/over key, serialized lock on first delivery including extras, exact 10 / adjacent 3 / otherwise 0 |
| M5 | Persisted per-match chat; 5 attempts per rolling 10 seconds per user; local abuse filter plus Gemini moderation, 422 blocked |
| M6 | Immediate deterministic commentary followed by asynchronous Gemini update; Q&A intent classification with deterministic factual response from MongoDB |
| M7 | Responsive layout, real form labels, keyboard focus, modal auth, connection/loading/error/empty states |
| G1 | Optional separate Redis-backed WS gateway sharing durable Mongo history; primary remains the single writer |
| G2 | Async innings summary with three highlights, persisted and broadcast; deterministic fallback |
| Bonus | Push, offline PWA and voice are not included |

**AI modes:** When a Gemini key is present, all deliveries trigger commentary generation. AI output is saved separately and sent as a commentary event. If AI is unavailable, initial factual commentary remains; moderation fails closed with 503 when the configured provider errors. Without a key, local filtering and deterministic Q&A are useful for a demo only; they do not replace real AI moderation. AI commentary/summary are generated text, not externally verified descriptions. Q&A responses are assembled by code from stored facts, not freeform model outputs.

### Match rules
Five-over innings, ten wickets max, simulated India and Australia lineups. First innings sets target; chase ends on reaching it or the innings limit. New games begin indefinitely; innings numbers are globally increasing (1,2,3,4…) to distinguish prediction records. Seq never resets in persistent mode. Legal balls alone advance the overs; both wide and no-ball add one extra. The simulator models simplified deliveries (no free hits, byes, leg byes, run-outs or real-world fixture results). Odd batter runs and end-of-over rotate strike; wickets bring the next batter in. If an innings ends mid-over, predictions for that started over settle on actual runs; an unstarted predicted over is void and earns no points. One bucket is adjacent if they share a boundary in the ordered bucket list.

## API contract
Responses are JSON. For protected routes use `Authorization: Bearer <token>`.

| Method/path | Request | Response |
|---|---|---|
| GET /api/health | — | {"status":"ok"} |
| POST /api/auth/signup | email,password,name | token,user (201) |
| POST /api/auth/login | email,password | token,user |
| GET /api/matches | — | {"matches":[...]} |
| GET /api/matches/demo | — | Match snapshot |
| GET /api/matches/demo/balls?since=0 | integer seq | {"balls":[...]} |
| POST /api/matches/demo/predictions | innings,over,bucket | {"prediction":...} (201) |
| GET /api/matches/demo/predictions | Bearer | {"predictions":[...]} |
| GET /api/matches/demo/leaderboard | — | {"leaderboard":[...]} |
| POST /api/matches/demo/chat | text + Bearer | {"message":...} (201) |
| GET /api/matches/demo/chat | — | {"messages":[...]} |
| POST /api/matches/demo/ask | question | {"answer":"..."} |
| POST /api/matches/demo/simulate | admin Bearer; optional runs,extra,wicket | {"ball":...} |
| GET /api/matches/demo/summaries | — | {"summaries":[...]} |

`ws://localhost:4000/ws?matchId=demo&since=0` sends historical balls after seq, then a ready snapshot, and live events. Ball event example:
```json
{"type":"ball","matchId":"demo","seq":1,"innings":1,"over":1,"ball":1,"batter":"R. Sharma","runs":4,"extras":0,"totalRuns":4,"extra":null,"wicket":false,"legal":true,"score":{"runs":4,"wickets":0,"overs":"0.1","runRate":24},"commentary":"R. Sharma — four runs!","commentarySource":"fallback"}
```
Other event types: commentary, chat, leaderboard, summary, ready, reset. Clients deduplicate by seq and reconnect using last accepted seq. A reset indicates client seq exceeds server history. HTTP 409 means duplicate or locked prediction; 401 missing/invalid auth; 403 non-admin; 422 moderated chat; 429 rate limit; 503 configured moderation temporarily unavailable.

### Example testing (PowerShell)
```powershell
Invoke-RestMethod http://localhost:4000/api/health
$fan = Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/auth/signup -ContentType application/json -Body '{"email":"fan@example.com","name":"Fan","password":"Password123"}'
$headers = @{Authorization="Bearer $($fan.token)"}
Invoke-RestMethod -Method Post -Uri http://localhost:4000/api/matches/demo/chat -Headers $headers -ContentType application/json -Body '{"text":"Great match!"}'
Invoke-RestMethod http://localhost:4000/api/matches/demo/balls?since=0
```

## Automated verification
```bash
npm test
npm run build
```
Node test runner covers auth roles, duplicate signup, scoring extras, wickets, innings rollover, WebSocket replay and local fan-out under 1s, predictions, rate limit/moderation, factual Q&A, asynchronous commentary and simulator. Gemini is mocked or local for tests. MongoDB, external Gemini, and Redis require separately configured services for end-to-end verification. To run the opt-in MongoDB restart test, set TEST_MONGODB_URI to a test MongoDB connection string; the test creates and removes a uniquely named temporary database.

### Optional G1 scale-out
```bash
docker compose -f compose.yaml -f compose.scale.yaml up --build
```
Connect one WS client to port 4000 and one to port 4001 with the same path. REST requests go to port 4000 only; both hubs consume the same committed deliveries. A production reverse proxy can load-balance /ws across these two ports while forwarding /api and frontend to primary. Pub/sub is live transport, MongoDB is replay source. Gateway subscribes before reading history and deduplicates overlapping events. It closes clients on sequence gaps, forcing replay. Do not run multiple primary simulators against the same database. Redis gateway is optional and has not been exercised against real Redis in the build environment.

## Deployment
Recommended: deploy one Docker web service on a host with WebSocket support, attach MongoDB Atlas, set environment variables from .env.example, set NODE_ENV=production, and expose PORT (4000 or provider-assigned port). The service must be always on; disable scale-to-zero/sleep for the simulator. Set ALLOWED_ORIGIN to your web app origin when deploying separately. If frontend is separate, set VITE_API_URL during build and route HTTPS/WSS to backend. Do not expose Mongo or Redis publicly. Use TLS, secrets management, monitored backups, IP/network restrictions and a reverse-proxy request rate limit before public traffic. For hosted Gemini choose an available model in your account.

## Notes
The app is a single-writer demo and not load-tested for millions of users. See ARCHITECTURE.md for tradeoffs and scaling path. No submission or hosting action has been taken.
