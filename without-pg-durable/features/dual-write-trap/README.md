# dual-write-trap (without-pg-durable)

Single-plane mode: job row and `dual_write_domain` insert happen in the same worker transaction path — no separate broker, so `orphanRisk: false`.

Compare with Valkey/AWS variants where broker-first ordering can orphan domain rows.
