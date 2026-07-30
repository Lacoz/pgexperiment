# ShopOps — pg_durable on Azure HorizonDB

Azure-only deployment shape of the **same ShopOps API** as [`with-pg-durable`](../with-pg-durable/), using **[Azure HorizonDB](https://learn.microsoft.com/en-us/azure/horizondb/overview)** (managed Postgres with `pg_durable` built in).

> HorizonDB is **preview** and **not available on AWS**. For local Podman demos use `with-pg-durable` / `with-pg-durable-elixir`.

## Components

1. **HorizonDB cluster** (Sweden Central in EU preview) — domain schema + `CREATE EXTENSION pg_durable`
2. **Azure Container Apps** — run the TS (`with-pg-durable/api`) or Elixir (`with-pg-durable-elixir`) API image
3. Env: `DATABASE_URL` → HorizonDB connection string (DB must be where `pg_durable` is enabled; follow [Durable Functions in HorizonDB](https://learn.microsoft.com/en-us/azure/horizondb/development/durable-functions))

## SQL bootstrap

Reuse the same migrations as the local stack:

- [`with-pg-durable/sql/001_schema.sql`](../with-pg-durable/sql/001_schema.sql)
- [`with-pg-durable/sql/002_seed.sql`](../with-pg-durable/sql/002_seed.sql)

On HorizonDB, skip the custom `000_extension.sql` image step — enable the extension per Azure docs (`shared_preload_libraries` / portal), then:

```sql
CREATE EXTENSION IF NOT EXISTS pg_durable;
```

## Feature parity

Same 20 ShopOps features and OpenAPI contract as other variants. Orchestration stays in SQL (`df.start`, signals, `&`, `~>`).

## Cost / lock-in

Documented in [docs/azure-horizondb.md](../docs/azure-horizondb.md). Managed HorizonDB has a **2 vCore** PAYG floor, so monthly cost is dominated by the database SKU compared with self-managed EC2 pg_durable on AWS.
