# with-valkey — ShopOps demo (Postgres + Valkey)

Third durability variant: **Postgres for business data**, **Valkey for job queue and orchestration state**. Same HTTP API as `with-pg-durable` and `without-pg-durable` (port **3003**).

## Quick start

```bash
cd with-valkey
docker compose up --build
# or: podman compose up --build
```

| Service | URL / port |
|---------|------------|
| API | http://localhost:3003 |
| Postgres | localhost:5435 |
| Valkey | localhost:6379 |
| mock-enricher | http://localhost:8082 |

```bash
curl -s http://localhost:3003/health | jq
curl -s -X POST http://localhost:3003/metrics/refresh | jq
# poll job
curl -s http://localhost:3003/jobs/<jobId> | jq
```

## Architecture

```
Client → Fastify API ─┬→ Postgres (orders, metrics, …)
                      └→ Valkey (jobs:stream, job:{id}, signal:{jobId})
                              ↑
                         Worker (XREADGROUP shopops)
                              └→ Postgres (domain side effects)
```

- **API** enqueues work: `HSET job:{id}` + `XADD jobs:stream`.
- **Worker** consumes the `shopops` consumer group, runs feature handlers (SQL + signals), updates job hash, `XACK`.
- **Signals** (`human-approval`, `webhook-callback`): worker sets `waiting_signal`, blocks on `BLPOP signal:{jobId}`.

See [valkey/README.md](./valkey/README.md) for key layout.

## Dual-write challenges

Feature **`dual-write-trap`** (`POST /demo/dual-write`) shows what happens when Postgres and Valkey are updated in different orders without a single transaction:

| `mode` | Order | Failure mode |
|--------|-------|--------------|
| `pg-first` | INSERT `dual_write_domain` → enqueue Valkey job | If enqueue fails, **domain row without job** |
| `broker-first` | Enqueue job → INSERT domain | If INSERT fails, **orphan job without domain** |
| `fail-after-pg` | INSERT domain → **500 before enqueue** | `orphanRisk: true`, no job id returned |

Set `CHAOS_DUAL_WRITE_MODE=fail-after-pg` to force the pg-first path to fail after Postgres write (same orphan symptom on default `pg-first` requests).

```bash
# Orphan domain row (no job)
curl -s -X POST http://localhost:3003/demo/dual-write \
  -H 'content-type: application/json' \
  -d '{"mode":"fail-after-pg"}' | jq

# Happy path — poll job for result
curl -s -X POST http://localhost:3003/demo/dual-write \
  -H 'content-type: application/json' \
  -d '{"mode":"pg-first"}' | jq
```

Unlike `with-pg-durable` (single Postgres plane), this stack **always** splits orchestration (Valkey) from domain data (Postgres). AOF helps Valkey survive restarts, but `FLUSHDB`, split-brain, or partial failures still produce orphans — the demo makes that visible.

## Intentional divergences (e2e `expect-divergence`)

| Feature | with-valkey behavior |
|---------|---------------------|
| `app-native-pdf` | Worker writes `engine: "node"`, artifact `node://invoice/...` |
| `http-enrichment` | `fetch(ENRICHER_URL)` → `source: "mock"` |
| `dual-write-trap` | Explicit pg-first / broker-first / fail-after-pg modes |
| `sync-low-latency` | Same sync SQL as other stacks (no Valkey on hot path) |

## Chaos ideas

```bash
# Wipe orchestration state (jobs lost; Postgres domain rows remain)
docker compose exec valkey valkey-cli FLUSHDB

# Restart worker mid-job (AOF + pending entries may replay)
docker compose restart worker
```

## Local dev (without Docker)

```bash
# terminal 1 — Postgres + Valkey via compose infra only
docker compose up postgres valkey mock-enricher

# terminal 2
cd api && npm install && DATABASE_URL=postgres://postgres:secret@localhost:5435/postgres \
  VALKEY_URL=redis://localhost:6379 PORT=3003 npm run dev

# terminal 3
cd worker && npm install && DATABASE_URL=... VALKEY_URL=... npm run dev
```
