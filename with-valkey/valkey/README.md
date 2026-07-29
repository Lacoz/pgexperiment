# Valkey key layout (with-valkey)

Postgres holds **business data only**. All job orchestration state lives in Valkey.

## Streams — job queue

| Key | Type | Purpose |
|-----|------|---------|
| `jobs:stream` | Stream | Main work queue; entries carry `jobId`, `feature`, `payload` |

Consumer group **`shopops`** is created by the worker on startup (`XGROUP CREATE jobs:stream shopops 0 MKSTREAM`).

Workers claim messages with `XREADGROUP GROUP shopops <consumer> COUNT 1 BLOCK 5000 STREAMS jobs:stream >`, process the job, then `XACK`.

## Job state — HASH

| Key pattern | Type | Fields |
|-------------|------|--------|
| `job:{id}` | HASH | `feature`, `status`, `result`, `error`, `payload` |

- **feature** — one of the 20 ShopOps feature ids
- **status** — `pending` \| `running` \| `completed` \| `failed` \| `cancelled` \| `waiting_signal`
- **result** — JSON string (canonical e2e shape when completed)
- **error** — error message when failed
- **payload** — JSON string (route-specific input passed at enqueue time)

## Signals — LIST

| Key pattern | Type | Purpose |
|-------------|------|---------|
| `signal:{jobId}` | List | External events (approval decisions, webhook callbacks) |

API `LPUSH signal:{jobId} <json>` where JSON is `{ "name": "<signalName>", "payload": { ... } }`.

Worker blocks on `BLPOP signal:{jobId} <timeout>` for `human-approval` and `webhook-callback` features.

## Optional — delayed jobs

| Key | Type | Purpose |
|-----|------|---------|
| `jobs:delayed` | Sorted set | Score = unix ms when due; member = job id (not used in happy-path demo) |

Scheduled-archive runs once immediately in the worker; a ZSET could back a cron poller in a fuller deployment.

## Durability notes

- AOF enabled (`--appendonly yes`) so stream entries and hashes survive restarts — until `FLUSHDB` or volume loss.
- Dual-write demos (`POST /demo/dual-write`) intentionally write Postgres and Valkey in different orders to surface orphan rows/jobs.
