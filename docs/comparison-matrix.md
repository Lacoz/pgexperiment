# Comparison matrix

Legend: **S** = strength, **W** = weak point / friction, **~** = acceptable.

| Feature | pg_durable | PG tables+worker | Valkey | AWS serverless |
|---------|------------|------------------|--------|----------------|
| parallel-aggregation | S `&` | W barriers | W fan-in | S SFN Parallel |
| etl-pipeline | S `~>` | ~ boilerplate | W dual-write | S SFN chain |
| order-processing | S vars | ~ | ~ | S |
| scheduled-archive | S cron | ~ cron table | S ZSET | S EventBridge |
| human-approval | S signal | ~ signals table | ~ list/BLPOP | S task token |
| conditional-branching | S `df.if` | ~ | ~ | S Choice |
| race-timeout | S race | W cancel siblings | W cancel | W cancel siblings |
| queue-drain-loop | S loop | ~ | S streams | S SQS/Map |
| multi-step-validation | S checkpoints | ~ | ~ | S history |
| crash-recovery | S resume | S if locks OK | W AOF settings | S Standard SFN |
| nested-parallel-sequence | S graph | W nested jobs | W app graph | S nested Parallel |
| inventory-reservation | S SQL locks | S same TX | **W split brain** | **W DDB vs PG** |
| refund-compensation | S | ~ | W dual-write | S Catch/Retry |
| nightly-report-cron | S | ~ | S | S + S3 |
| webhook-callback | S | ~ | ~ | S task token |
| app-native-pdf | **W SQL** | S Node | S Node | **S Lambda+S3** |
| http-enrichment | **W allowlist** | S fetch | S fetch | S Lambda fetch |
| bulk-per-row | **W N instances** | W N jobs | S/W throughput | S Map / W limits |
| dual-write-trap | N/A single plane | mild | **W showcase** | **W StartExecution** |
| sync-low-latency | **W if misused** | S SQL | S SQL | **W cold start** |

Elixir variants (`with-pg-durable-elixir`, `without-pg-durable-elixir`) mirror the first two columns (same strengths/weak points; different language runtime: Bandit/Plug/Postgrex vs Fastify).

Parity: `strict` features must match business `result` fields in e2e. `expect-divergence` allows engine/source/orphanRisk/latency differences.
