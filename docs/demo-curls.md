# ShopOps scripts

## Reset seed (per stack)

```bash
podman exec -i without-pg-durable_db_1 psql -U postgres < shared/sql/002_seed.sql
```

## Curl smoke (without-pg-durable)

```bash
BASE=http://localhost:3002
curl -s $BASE/health | jq .
JOB=$(curl -s -X POST $BASE/metrics/refresh | jq -r .jobId)
sleep 1
curl -s $BASE/jobs/$JOB | jq .
```
