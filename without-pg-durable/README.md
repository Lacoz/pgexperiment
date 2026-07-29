# without-pg-durable

ShopOps demo stack using **plain Postgres job tables** instead of pg_durable. A Node worker polls `job_queue` with `FOR UPDATE SKIP LOCKED` and executes feature handlers that update the same domain schema as the other variants.

## Quick start

```bash
docker compose up --build
```

| Service        | URL / port                          |
|----------------|-------------------------------------|
| API            | http://localhost:3002               |
| Postgres       | localhost:5434 (`postgres` / `secret`) |
| Mock enricher  | http://localhost:8082               |

## Architecture

- **API** — Fastify HTTP layer; enqueues jobs into `job_queue`, reads status/results, writes `job_signals` for approval/webhook flows.
- **Worker** — Polls every 500ms, claims one pending job, runs the matching handler, sets `completed` / `failed` / `waiting_signal`.
- **DB** — Domain tables (`001_schema.sql`, `002_seed.sql`) plus orchestration tables (`003_job_tables.sql`).

## Endpoints

Identical contract to all four variants — see [`../shared/openapi.yaml`](../shared/openapi.yaml).

```bash
curl http://localhost:3002/health
curl http://localhost:3002/features
curl -X POST http://localhost:3002/metrics/refresh
curl http://localhost:3002/jobs/<jobId>
```

Feature-specific notes live under [`features/`](features/).

## Local dev (without Docker)

```bash
# Terminal 1 — Postgres on 5434 with init SQL applied
# Terminal 2
cd api && npm install && DATABASE_URL=postgres://postgres:secret@localhost:5434/postgres npm run dev
# Terminal 3
cd worker && npm install && DATABASE_URL=postgres://postgres:secret@localhost:5434/postgres npm run dev
```
