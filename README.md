# ShopOps durability quad-demo

Four parallel TypeScript implementations of the **same ShopOps HTTP API**, comparing durability/orchestration approaches:

| Folder | Port | Orchestration |
|--------|------|----------------|
| [with-pg-durable](with-pg-durable/) | 3001 | [pg_durable](https://microsoft.github.io/pg_durable/) inside Postgres 17 |
| [without-pg-durable](without-pg-durable/) | 3002 | Job tables + Node worker (`SKIP LOCKED`) |
| [with-valkey](with-valkey/) | 3003 | Valkey Streams/Hashes + worker; Postgres for domain data |
| [with-aws-serverless](with-aws-serverless/) | 3004 | AWS CDK v2 → Lambda/SFN/DDB/S3 (LocalStack) + local Fastify adapter |

Shared contract: [shared/openapi.yaml](shared/openapi.yaml) · Zod schemas in [shared/schemas](shared/schemas) · **20 features** under each stack’s `features/`.

## Quick start (Podman Compose)

```bash
# Terminal 1–4 (can run all at once)
cd with-pg-durable && podman compose up --build
cd without-pg-durable && podman compose up --build
cd with-valkey && podman compose up --build
cd with-aws-serverless && podman compose up --build
```

> **Note:** `with-pg-durable` uses `ghcr.io/microsoft/pg_durable:0.2.2-pg17` (`platform: linux/amd64`). On Apple Silicon, Podman will emulate amd64.

Health checks:

```bash
curl http://localhost:3001/health
curl http://localhost:3002/health
curl http://localhost:3003/health
curl http://localhost:3004/health
```

## E2E parity tests

```bash
cd e2e && npm install
# stacks must be up
VARIANTS=without,valkey,aws npm test          # subset while pg_durable pulls
VARIANTS=pg-durable,without,valkey,aws npm run test:e2e:all
```

Tests matrix the same cases over each base URL and assert canonical business outcomes. Features tagged `expect-divergence` (PDF engine, HTTP allowlist, dual-write, latency) allow stack-specific fields but still require successful completion / sync cart add.

## Docs

- [docs/comparison-matrix.md](docs/comparison-matrix.md) — strengths / weak points per feature × stack
- [docs/chaos-demos.md](docs/chaos-demos.md) — restart / flush / dual-write chaos
- [docs/aws-service-map.md](docs/aws-service-map.md) — feature → AWS service mapping

## Demo curls

```bash
# Parallel metrics refresh
curl -s -X POST http://localhost:3002/metrics/refresh
# → {"jobId":"...","status":"pending"}
# poll
curl -s http://localhost:3002/jobs/<jobId>

# Human approval
curl -s -X POST http://localhost:3002/approvals
curl -s -X POST http://localhost:3002/approvals/<jobId>/signal -H 'content-type: application/json' -d '{"decision":"approved"}'

# Sync cart (not durable)
curl -s -X POST http://localhost:3002/cart/add -H 'content-type: application/json' -d '{"cartId":"cart-demo","sku":"sku-apple"}'
```

## Design intent

- **pg_durable:** SQL DSL (`~>`, `&`, `|=>`, `df.if`, signals) — minimal app code; weak on arbitrary Node/PDF and unrestricted `df.http()`.
- **without:** Explicit queues/steps/retries — more code, same DB plane as data.
- **Valkey:** Fast broker patterns; **dual-write** traps between Postgres and Valkey.
- **AWS:** Managed Step Functions / Lambda / DynamoDB / S3 via **CDK**; cold starts and multi-service ops as tradeoffs. Local path uses LocalStack + Fastify adapter hosting the same handler module.
