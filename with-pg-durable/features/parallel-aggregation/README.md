# parallel-aggregation (with-pg-durable)

Uses `df.start` with `&` fan-out then `~>` to update `metrics_snapshot` and refresh the materialized view.

**Strength:** SQL-native parallel join next to the data.
