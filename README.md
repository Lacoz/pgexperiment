# ShopOps durability multi-demo

Parallel implementations of the **same ShopOps HTTP API**, comparing durability/orchestration approaches and languages (TypeScript + Elixir).

| Folder | Port | Language | Orchestration |
|--------|------|----------|----------------|
| [with-pg-durable](with-pg-durable/) | 3001 | TypeScript | [pg_durable](https://microsoft.github.io/pg_durable/) inside Postgres 17 |
| [without-pg-durable](without-pg-durable/) | 3002 | TypeScript | Job tables + Node worker (`SKIP LOCKED`) |
| [with-valkey](with-valkey/) | 3003 | TypeScript | Valkey Streams/Hashes + worker; Postgres for domain data |
| [with-aws-serverless](with-aws-serverless/) | 3004 | TypeScript | AWS CDK v2 → Lambda/SFN/DDB/S3 (LocalStack) |
| [with-pg-durable-elixir](with-pg-durable-elixir/) | 3005 | **Elixir** | pg_durable via Postgrex (`df.start` / `df.signal`) |
| [without-pg-durable-elixir](without-pg-durable-elixir/) | 3006 | **Elixir** | Job tables + GenServer worker (`SKIP LOCKED`) |
| [with-pg-durable-azure](with-pg-durable-azure/) | — (Azure) | TS or Elixir API | **Azure HorizonDB** managed pg_durable (**Azure-only**) |

Shared contract: [shared/openapi.yaml](shared/openapi.yaml) · Zod schemas in [shared/schemas](shared/schemas) · **20 features**.

## Quick start (Podman Compose)

```bash
cd with-pg-durable && podman compose up --build
cd without-pg-durable && podman compose up --build
cd with-valkey && podman compose up --build
cd with-aws-serverless && podman compose up --build
cd with-pg-durable-elixir && podman compose up --build
cd without-pg-durable-elixir && podman compose up --build
```

> **Note:** pg_durable images use `platform: linux/amd64`. On Apple Silicon, Podman emulates amd64.

```bash
curl http://localhost:3001/health
curl http://localhost:3005/health   # Elixir + pg_durable
curl http://localhost:3006/health   # Elixir without
```

## E2E parity tests

```bash
cd e2e && npm install
VARIANTS=without-elixir,pg-durable-elixir npm test
VARIANTS=pg-durable,without,valkey,aws,pg-durable-elixir,without-elixir npm test
```

## Docs

- [docs/comparison-matrix.md](docs/comparison-matrix.md)
- [docs/chaos-demos.md](docs/chaos-demos.md)
- [docs/aws-service-map.md](docs/aws-service-map.md)
- [docs/azure-horizondb.md](docs/azure-horizondb.md) — managed pg_durable on **Azure HorizonDB** (lock-in)

## Design intent

- **pg_durable (TS / Elixir):** SQL DSL — thin app layer; language is interchangeable for the API shell.
- **pg_durable on Azure HorizonDB:** same SQL orchestration, managed DB; **cannot run on AWS** (cloud-only SKU).
- **without (TS / Elixir):** Explicit queues/workers — same pattern, different runtime (Node vs GenServer).
- **Valkey / AWS:** Extra durability planes and managed cloud orchestration (TS only in this repo).
