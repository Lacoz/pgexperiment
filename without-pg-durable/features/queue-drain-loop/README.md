# queue-drain-loop (without-pg-durable)

Worker loops in-process, marking one `work_queue` row `done` per iteration until none remain.

**Trade-off:** Drain progress is not checkpointed per row in SQL — a worker crash mid-loop leaves partial drain until retry.
