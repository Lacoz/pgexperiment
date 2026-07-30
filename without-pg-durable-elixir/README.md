# without-pg-durable-elixir

ShopOps API in **Elixir** without pg_durable — Postgres job tables + `GenServer` worker (`FOR UPDATE SKIP LOCKED`).

```bash
podman compose up --build
curl http://localhost:3006/health
```

- API+worker in one OTP app on `:3006`, Postgres `:5438`
- Same HTTP contract as the TypeScript `without-pg-durable` stack
