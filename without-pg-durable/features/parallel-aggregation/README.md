# parallel-aggregation (without-pg-durable)

Worker runs three count queries in one handler, updates `metrics_snapshot`, and refreshes `metrics_dashboard`.

**Trade-off:** Fan-out is application-level (single worker thread) rather than SQL-native `&` parallelism inside the database.
