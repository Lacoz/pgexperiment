# Comparison matrix

Legend: **S** = strength, **W** = weak point / friction, **~** = acceptable.

| Feature | pg_durable | PG tables+worker | Valkey | AWS serverless | HorizonDB (Azure) |
|---------|------------|------------------|--------|----------------|-------------------|
| parallel-aggregation | S `&` | W barriers | W fan-in | S SFN Parallel | S (same `df`) |
| etl-pipeline | S `~>` | ~ boilerplate | W dual-write | S SFN chain | S |
| order-processing | S vars | ~ | ~ | S | S |
| scheduled-archive | S cron | ~ cron table | S ZSET | S EventBridge | S |
| human-approval | S signal | ~ signals table | ~ list/BLPOP | S task token | S |
| conditional-branching | S `df.if` | ~ | ~ | S Choice | S |
| race-timeout | S race | W cancel siblings | W cancel | W cancel siblings | S |
| queue-drain-loop | S loop | ~ | S streams | S SQS/Map | S |
| multi-step-validation | S checkpoints | ~ | ~ | S history | S |
| crash-recovery | S resume | S if locks OK | W AOF settings | S Standard SFN | S (+ managed HA storage) |
| nested-parallel-sequence | S graph | W nested jobs | W app graph | S nested Parallel | S |
| inventory-reservation | S SQL locks | S same TX | **W split brain** | **W DDB vs PG** | S |
| refund-compensation | S | ~ | W dual-write | S Catch/Retry | S |
| nightly-report-cron | S | ~ | S | S + S3 | S |
| webhook-callback | S | ~ | ~ | S task token | S |
| app-native-pdf | **W SQL** | S Node | S Node | **S Lambda+S3** | **W SQL** (same) |
| http-enrichment | **W allowlist** | S fetch | S fetch | S Lambda fetch | **W allowlist** |
| bulk-per-row | **W N instances** | W N jobs | S/W throughput | S Map / W limits | **W N instances** |
| dual-write-trap | N/A single plane | mild | **W showcase** | **W StartExecution** | N/A |
| sync-low-latency | **W if misused** | S SQL | S SQL | **W cold start** | **W if misused** |
| Cloud portability | S (self-host PG) | S | S | **W AWS APIs** | **W Azure-only** |

Elixir variants (`with-pg-durable-elixir`, `without-pg-durable-elixir`) mirror the first two columns (same strengths/weak points; different language runtime: Bandit/Plug/Postgrex vs Fastify).

**HorizonDB** = same pg_durable SQL surface, managed on Azure only — see [azure-horizondb.md](azure-horizondb.md).

Parity: `strict` features must match business `result` fields in e2e. `expect-divergence` allows engine/source/orphanRisk/latency differences.
