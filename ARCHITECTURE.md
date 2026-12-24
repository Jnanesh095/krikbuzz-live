# Architecture — Krikbuzz Live

## Data flow
```mermaid
flowchart TD
    F[React client] -->|REST / JWT| API[Express primary]
    F <-->|WebSocket / since| HUB[Primary WS hub]
    SIM[2.5s simulator] --> Q[Serialized mutation queue]
    API --> Q
    Q -->|Persist event| M[(MongoDB)]
    Q -->|After insert| HUB
    Q -->|Async| AI[Gemini commentary / summary]
    AI --> M
    AI --> HUB
    API -->|Moderation / intent| AI
    HUB -->|Optional publish| R[(Redis pub/sub)]
    R --> G[Secondary WS gateway]
    G -->|Replay| M
    F <-->|Optional WS replica| G
```

### Collections and indexes
- users: id, email (unique), bcrypt passwordHash, name, role.
- balls: unique matchId/seq, innings, over, legal ball, runs, extras, wicket, batter, score, batter totals, nextState, overTotal, AI commentary.
- predictions: unique matchId/userId/innings/over, bucket, nullable points, actualRuns, void flag.
- chat: id, userId, name, matchId, createdAt, text. Indexes by match/time, user/time.
- summaries: unique matchId/innings, highlights, source.

### Ordering and recovery
One primary owns the simulator and all mutations that depend on innings state. The serial queue linearizes prediction acceptance and delivery commit. A delivery includes the complete state needed to resume; it is inserted before broadcasting or advancing in-memory sequence. On restart, read latest durable ball and resume from nextState. Predictions are settled after a completed over and reconciled at startup for interrupted settlements. Unstarted overs in the completed innings are void.

A primary WebSocket joins through the same queue: query all seq > since, send them in order, then send ready, then join live clients. This prevents a delivery from slipping between historical replay and subscription. The browser drops duplicate events and closes/replays on gaps. Heartbeats remove dead sockets; bufferedAmount limits slow connections.

In scale mode, Redis carries live events from the single primary to the secondary gateway. Gateway registers a pending buffer before querying MongoDB, replays durable history first, then applies buffered messages and deduplicates. Redis is not a durable queue; disconnect or gap triggers client reconnect. For production use Redis Streams or a transactional outbox to strengthen crash recovery and broker failure guarantees, partition matches by writer, and use paginated streaming replay and backpressure rather than loading arbitrarily long history into memory.

### Predictions
For a pending state the open over is the current over if it has not started, or the following over if it has. An extra starts an over even though it does not advance legal balls. Predictions are bound to globally unique innings numbers. Settlement computes the actual over runs, maps ranges 0–5, 6–10, 11+, and awards 10 exact, 3 next bucket, 0 otherwise. Leaderboard sums settled entries. No points for unstarted/void predictions.

### AI safety and latency
Each delivery broadcasts immediately with event-derived fallback commentary. Async Gemini call writes the result later and publishes a separate event keyed by seq. Calls time out. Moderation has a conservative local filter and strict provider ALLOW/BLOCK classification, configured failures deny rather than silently allowing. Chat request rate limiting is local to one writer process; production needs durable/distributed limit counters and account/IP protections. For Q&A, Gemini classifies a question into supported intents only. Code computes answers from stored current-innings data, or refuses unsupported questions. The application does not expose the API key or allow the model to query the database directly.

### Production considerations / limitations
The single-primary design prevents collisions but is not high availability. Add leader election + fencing, durable async job/outbox, Redis stream replay and horizontally partitioned match workers for large scale. Gemini quota and latency can prevent commentary generation; deterministic fallback remains visible. Stronger factual checking of freeform commentary and summaries, moderation evaluation, distributed abuse protection and monitoring are recommended. No live cricket feed, no real match affiliation. The frontend maintains 400 recent balls in memory and uses server replay for reconnect. Persistent history is intentionally retained indefinitely for the evaluation contract; establish archival and retention strategy for long-running production use.
