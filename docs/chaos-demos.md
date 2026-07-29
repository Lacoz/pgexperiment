# Chaos demos

## Kill worker mid-job

```bash
# without-pg-durable / with-valkey
podman compose -f without-pg-durable/compose.yaml stop worker
# start a long crash-recovery job, then:
podman compose -f without-pg-durable/compose.yaml start worker
# Observe resume vs duplicate processing
```

## Restart Postgres mid-flight

```bash
curl -X POST http://localhost:3001/demo/crash-midway
podman compose -f with-pg-durable/compose.yaml restart db
# pg_durable should resume from checkpoint after worker re-inits
```

## Flush Valkey

```bash
podman exec -it with-valkey-valkey-1 valkey-cli FLUSHDB
# In-flight job hashes/streams disappear — contrast with Postgres job tables / pg_durable
```

## Dual-write failure (Valkey / AWS)

```bash
curl -X POST http://localhost:3003/demo/dual-write \
  -H 'content-type: application/json' \
  -d '{"mode":"fail-after-pg"}'
# Expect domain row without broker job (orphanRisk)
```

## LocalStack stop (AWS)

```bash
podman compose -f with-aws-serverless/compose.yaml stop localstack
# Standard SFN would resume after restart when using real task tokens;
# Express workflows are lost — demo documents the tradeoff.
```
