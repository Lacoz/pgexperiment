# with-pg-durable

ShopOps API orchestrated with [pg_durable](https://microsoft.github.io/pg_durable/) inside PostgreSQL 17.

```bash
podman compose up --build
curl http://localhost:3001/health
```

- Postgres image: `ghcr.io/microsoft/pg_durable:0.2.2-pg17` (`platform: linux/amd64`)
- Database must be `postgres`
- API is a thin Fastify layer calling `df.start` / `df.status` / `df.signal`

See `features/*/README.md` and root `docs/comparison-matrix.md`.
