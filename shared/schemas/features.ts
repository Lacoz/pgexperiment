export const FEATURE_IDS = [
  "parallel-aggregation",
  "etl-pipeline",
  "order-processing",
  "scheduled-archive",
  "human-approval",
  "conditional-branching",
  "race-timeout",
  "queue-drain-loop",
  "multi-step-validation",
  "crash-recovery",
  "nested-parallel-sequence",
  "inventory-reservation",
  "refund-compensation",
  "nightly-report-cron",
  "webhook-callback",
  "app-native-pdf",
  "http-enrichment",
  "bulk-per-row",
  "dual-write-trap",
  "sync-low-latency",
] as const;

export type FeatureId = (typeof FEATURE_IDS)[number];

export type ParityTag = "strict" | "expect-divergence" | "skip";

export const FEATURE_META: Record<
  FeatureId,
  { title: string; parity: ParityTag; note?: string }
> = {
  "parallel-aggregation": { title: "Parallel aggregation", parity: "strict" },
  "etl-pipeline": { title: "ETL pipeline", parity: "strict" },
  "order-processing": { title: "Order processing", parity: "strict" },
  "scheduled-archive": { title: "Scheduled archive", parity: "strict" },
  "human-approval": { title: "Human approval", parity: "strict" },
  "conditional-branching": { title: "Conditional branching", parity: "strict" },
  "race-timeout": { title: "Race with timeout", parity: "strict" },
  "queue-drain-loop": { title: "Queue drain loop", parity: "strict" },
  "multi-step-validation": { title: "Multi-step validation", parity: "strict" },
  "crash-recovery": { title: "Crash recovery checkpoint", parity: "strict" },
  "nested-parallel-sequence": {
    title: "Nested parallel then sequence",
    parity: "strict",
  },
  "inventory-reservation": {
    title: "Inventory reservation",
    parity: "strict",
  },
  "refund-compensation": { title: "Refund compensation saga", parity: "strict" },
  "nightly-report-cron": { title: "Nightly report cron", parity: "strict" },
  "webhook-callback": { title: "Webhook callback wait", parity: "strict" },
  "app-native-pdf": {
    title: "App-native PDF generation",
    parity: "expect-divergence",
    note: "pg_durable is SQL-shaped; PDF is generated via stub SQL marker or external worker depending on stack",
  },
  "http-enrichment": {
    title: "HTTP enrichment",
    parity: "expect-divergence",
    note: "pg_durable published image restricts df.http() allowlist",
  },
  "bulk-per-row": { title: "Bulk per-row workflows", parity: "strict" },
  "dual-write-trap": {
    title: "Dual-write trap demo",
    parity: "expect-divergence",
    note: "Valkey/AWS showcase lost/orphan jobs; single-plane stacks are mild",
  },
  "sync-low-latency": {
    title: "Sync low-latency cart add",
    parity: "expect-divergence",
    note: "Latency differs by stack; business outcome (cart row) must match",
  },
};
