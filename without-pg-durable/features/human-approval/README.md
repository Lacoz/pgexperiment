# human-approval (without-pg-durable)

API enqueues a job with `approvalId` in the payload. The worker sets `waiting_signal` until `POST /approvals/:id/signal` inserts a row into `job_signals`.

**Strength:** Explicit signal table — easy to inspect blocked jobs. **Risk:** Worker must poll; no durable wait primitive in SQL.
