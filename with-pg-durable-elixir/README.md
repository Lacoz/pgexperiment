# with-pg-durable-elixir

ShopOps API in **Elixir** (Bandit + Plug + Postgrex) orchestrated with **pg_durable**.

```bash
podman compose up --build
curl http://localhost:3005/health
```

- API `:3005`, Postgres `:5437` (`ghcr.io/microsoft/pg_durable:0.2.2-pg17`, `platform: linux/amd64`)
- Same HTTP contract as the TypeScript variants
- Workflows started via `df.start` / signals via `df.signal`
