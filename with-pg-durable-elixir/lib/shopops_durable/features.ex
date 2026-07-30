defmodule ShopopsDurable.Features do
  @features [
    {"parallel-aggregation", "Parallel aggregation", "strict"},
    {"etl-pipeline", "ETL pipeline", "strict"},
    {"order-processing", "Order processing", "strict"},
    {"scheduled-archive", "Scheduled archive", "strict"},
    {"human-approval", "Human approval", "strict"},
    {"conditional-branching", "Conditional branching", "strict"},
    {"race-timeout", "Race with timeout", "strict"},
    {"queue-drain-loop", "Queue drain loop", "strict"},
    {"multi-step-validation", "Multi-step validation", "strict"},
    {"crash-recovery", "Crash recovery checkpoint", "strict"},
    {"nested-parallel-sequence", "Nested parallel then sequence", "strict"},
    {"inventory-reservation", "Inventory reservation", "strict"},
    {"refund-compensation", "Refund compensation saga", "strict"},
    {"nightly-report-cron", "Nightly report cron", "strict"},
    {"webhook-callback", "Webhook callback wait", "strict"},
    {"app-native-pdf", "App-native PDF generation", "expect-divergence"},
    {"http-enrichment", "HTTP enrichment", "expect-divergence"},
    {"bulk-per-row", "Bulk per-row workflows", "strict"},
    {"dual-write-trap", "Dual-write trap demo", "expect-divergence"},
    {"sync-low-latency", "Sync low-latency cart add", "expect-divergence"}
  ]

  def list do
    Enum.map(@features, fn {id, title, parity} ->
      %{id: id, title: title, parity: parity}
    end)
  end
end
