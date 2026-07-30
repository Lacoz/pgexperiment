# Azure HorizonDB alternative (pg_durable managed)

**Cloud lock-in:** this path runs **only on Azure**. [Azure HorizonDB](https://learn.microsoft.com/en-us/azure/horizondb/overview) is Microsoft’s managed PostgreSQL service with **`pg_durable` built in** (preview). There is no AWS / GCP equivalent managed SKU for pg_durable — on AWS you self-host the extension (see `with-pg-durable` EC2 model).

## Architecture (ShopOps)

| Layer | Azure service | Role |
|-------|---------------|------|
| Domain + orchestration | **HorizonDB** | Postgres 17 + `pg_durable` (`df.*`) + HA storage |
| HTTP API | **Container Apps** (consumption) | Same ShopOps routes as `with-pg-durable` (TS or Elixir) |
| Ingress | ACA built-in HTTPS | No Application Gateway in baseline |
| Optional AI | `azure_ai` on HorizonDB | Not required for ShopOps parity demos |

```text
Client → Container Apps (ShopOps API)
              ↓ Postgrex / node-pg
         HorizonDB (pg_durable background worker)
              ↓
         domain tables + df / duroxide schemas
```

## vs self-managed pg_durable on AWS

| | AWS `with-pg-durable` | Azure HorizonDB |
|--|----------------------|-----------------|
| Postgres | EC2 / custom image | Managed HorizonDB |
| Extension | You install/`shared_preload_libraries` | Provided by service |
| Regions (EU) | any (e.g. `eu-west-1`) | Preview EU: **Sweden Central** (retail prices also published for West Europe) |
| Min compute (model) | `t4g.micro` | **2 vCores** PAYG |
| Orchestration tax | $0 extra plane | included in DB |

## Local / repo status

There is **no Podman Compose** for HorizonDB (cloud-only). Use:

- Local learning: `with-pg-durable` / `with-pg-durable-elixir` (Docker image)
- Production-shaped Azure: deploy the same API image to Container Apps and point `DATABASE_URL` at a HorizonDB cluster (`CREATE EXTENSION pg_durable`)

See [with-pg-durable-azure/README.md](../with-pg-durable-azure/README.md).

## Cost model pointers

See Cursor canvases **aws-cost-lineitems-audit** (filter `azure_horizondb`) and **aws-cost-eu-west-1** for line items vs AWS stacks.

Prices from **Azure Retail Prices API** (`productName` contains `HorizonDB`), region **swedencentral**, compared against AWS **eu-west-1**.
