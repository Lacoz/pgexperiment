# webhook-callback (without-pg-durable)

`POST /render/start` creates a job that enters `waiting_signal`. External callback via `POST /hooks/complete` writes `job_signals`; worker completes with `{ renderStatus }`.

Same polling pattern as human-approval, keyed by `jobId` in the webhook body.
