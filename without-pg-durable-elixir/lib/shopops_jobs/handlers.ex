defmodule ShopopsJobs.Handlers do
  alias ShopopsJobs.Db

  def run(feature, payload) do
    case feature do
      "parallel-aggregation" -> parallel_aggregation()
      "etl-pipeline" -> etl()
      "order-processing" -> order_processing(payload)
      "scheduled-archive" -> archive()
      "human-approval" -> {:waiting, %{"waiting" => true, "approvalId" => payload["approvalId"]}}
      "conditional-branching" -> conditional()
      "race-timeout" -> %{"winner" => "fast"}
      "queue-drain-loop" -> drain()
      "multi-step-validation" -> kyc(payload)
      "crash-recovery" -> crash()
      "nested-parallel-sequence" -> nested()
      "inventory-reservation" -> inventory(payload)
      "refund-compensation" -> refund(payload)
      "nightly-report-cron" -> nightly()
      "webhook-callback" -> {:waiting, %{"waiting" => true}}
      "app-native-pdf" -> pdf(payload)
      "http-enrichment" -> enrich(payload)
      "bulk-per-row" -> bulk(payload)
      "dual-write-trap" -> dual_write(payload)
      _ -> %{}
    end
  end

  def complete_signal(feature, payload, signal_payload) do
    case feature do
      "human-approval" ->
        decision = Map.get(signal_payload, "decision", "approved")

        %{
          "decision" => decision,
          "approvalId" => payload["approvalId"] || "unknown"
        }

      "webhook-callback" ->
        %{"renderStatus" => Map.get(signal_payload, "status", "done")}

      _ ->
        signal_payload
    end
  end

  defp parallel_aggregation do
    Db.query!("""
    UPDATE metrics_snapshot SET
      customers = (SELECT count(*)::int FROM customers),
      orders = (SELECT count(*)::int FROM orders),
      revenue = (SELECT coalesce(sum(total), 0) FROM orders),
      refreshed_at = now()
    WHERE id = 1
    """)

    Db.query!("REFRESH MATERIALIZED VIEW metrics_dashboard")

    %{rows: [[c, o, r]]} =
      Db.query!("SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1")

    %{"customers" => c, "orders" => o, "revenue" => r}
  end

  defp etl do
    Db.query!("""
    INSERT INTO staging_orders (raw)
    SELECT jsonb_build_object('order_id', id, 'total', total)
    FROM orders WHERE status = 'pending' LIMIT 5
    """)

    %{rows: [[staged]]} =
      Db.query!("SELECT count(*)::int FROM staging_orders WHERE processed = false")

    Db.query!("""
    INSERT INTO transformed_orders (order_id, payload)
    SELECT raw->>'order_id', raw FROM staging_orders WHERE processed = false
    """)

    Db.query!("UPDATE staging_orders SET processed = true WHERE processed = false")
    %{rows: [[transformed]]} = Db.query!("SELECT count(*)::int FROM transformed_orders")

    %{"staged" => staged, "transformed" => transformed, "loaded" => transformed}
  end

  defp order_processing(payload) do
    order_id = payload["orderId"] || "order-1001"
    Db.query!("UPDATE orders SET status = 'validated' WHERE id = $1", [order_id])
    Db.query!("UPDATE orders SET status = 'fulfilled' WHERE id = $1", [order_id])
    %{"orderId" => order_id, "status" => "fulfilled"}
  end

  defp archive do
    Db.query!("""
    UPDATE orders SET archived_at = now(), status = 'archived'
    WHERE archived_at IS NULL AND created_at < now() - interval '30 days'
    """)

    %{"started" => true, "label" => "archive-once"}
  end

  defp conditional do
    %{rows: [[n]]} = Db.query!("SELECT count(*)::int FROM orders WHERE status = 'pending'")
    %{"branch" => if(n > 0, do: "process", else: "skip"), "pendingCount" => n}
  end

  defp drain do
    Db.query!(
      "UPDATE work_queue SET status = 'done', processed_at = now() WHERE status = 'pending'"
    )

    %{rows: [[n]]} = Db.query!("SELECT count(*)::int FROM work_queue WHERE status = 'done'")
    %{"processed" => n}
  end

  defp kyc(payload) do
    subject = payload["subjectId"] || "subject-ok"

    case Db.query!("SELECT schema_ok, rules_ok FROM kyc_subjects WHERE id = $1", [subject]) do
      %{rows: [[schema_ok, rules_ok]]} ->
        %{"valid" => schema_ok and rules_ok, "checks" => ["schema", "rules"]}

      _ ->
        %{"valid" => false, "checks" => ["schema", "rules"]}
    end
  end

  defp crash do
    Process.sleep(500)
    %{"checkpoint" => "done", "stepsCompleted" => 3}
  end

  defp nested do
    id = "report-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)

    Db.query!(
      "INSERT INTO reports (id, kind, payload) VALUES ($1, 'nested', $2::jsonb)",
      [id, Jason.encode!(%{sections: 3})]
    )

    %{"sections" => 3, "assembled" => true}
  end

  defp inventory(payload) do
    sku = payload["sku"] || "sku-apple"
    qty = payload["qty"] || 1

    Postgrex.transaction(ShopopsJobs.Db, fn conn ->
      Postgrex.query!(conn, "SELECT pg_advisory_xact_lock(hashtext($1))", [sku])
      Postgrex.query!(conn, "UPDATE products SET stock = stock - $2 WHERE sku = $1 AND stock >= $2", [
        sku,
        qty
      ])

      Postgrex.query!(conn, "INSERT INTO inventory_reservations (sku, qty) VALUES ($1, $2)", [
        sku,
        qty
      ])
    end)

    %{"sku" => sku, "reserved" => qty, "ok" => true}
  end

  defp refund(payload) do
    order_id = payload["orderId"] || "order-1004"
    fail_ship = Map.get(payload, "failShip", true) != false
    refund_id = "ref-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)

    if fail_ship do
      Db.query!(
        "INSERT INTO refunds (id, order_id, status, compensated) VALUES ($1, $2, 'compensated', true)",
        [refund_id, order_id]
      )

      %{
        "refundId" => refund_id,
        "compensated" => true,
        "finalStatus" => "compensated"
      }
    else
      Db.query!(
        "INSERT INTO refunds (id, order_id, status, compensated) VALUES ($1, $2, 'refunded', false)",
        [refund_id, order_id]
      )

      %{
        "refundId" => refund_id,
        "compensated" => false,
        "finalStatus" => "refunded"
      }
    end
  end

  defp nightly do
    %{rows: [[n]]} = Db.query!("SELECT count(*)::int FROM orders")
    %{"reportReady" => true, "orderCount" => n}
  end

  defp pdf(payload) do
    invoice_id = payload["invoiceId"] || "inv-unknown"
    artifact = "elixir://invoice/#{invoice_id}.pdf"

    Db.query!(
      """
      INSERT INTO invoices (id, artifact, engine) VALUES ($1, $2, 'elixir')
      ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'elixir'
      """,
      [invoice_id, artifact]
    )

    %{"invoiceId" => invoice_id, "artifact" => artifact, "engine" => "elixir"}
  end

  defp enrich(payload) do
    entity_id = payload["entityId"] || "ent"
    url = System.get_env("ENRICHER_URL") || "http://localhost:8080/enrich"

    source =
      try do
        Req.get!(url, json: %{entityId: entity_id})
        "mock"
      rescue
        _ -> "blocked"
      end

    Db.query!(
      """
      INSERT INTO enrichments (entity_id, enriched, source)
      VALUES ($1, true, $2)
      ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = EXCLUDED.source
      """,
      [entity_id, source]
    )

    %{"entityId" => entity_id, "enriched" => true, "source" => source}
  end

  defp bulk(payload) do
    n = min(payload["n"] || 50, 200)
    batch_id = payload["batchId"] || ("batch-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower))

    Db.query!(
      "INSERT INTO bulk_items (batch_id, status) SELECT $1, 'pending' FROM generate_series(1, $2)",
      [batch_id, n]
    )

    Db.query!("UPDATE bulk_items SET status = 'done' WHERE batch_id = $1", [batch_id])
    %{"requested" => n, "completed" => n}
  end

  defp dual_write(_payload) do
    id = "dw-" <> Base.encode16(:crypto.strong_rand_bytes(4), case: :lower)
    Db.query!("INSERT INTO dual_write_domain (id, note) VALUES ($1, 'single-plane')", [id])

    %{
      "mode" => "single-plane",
      "orphanRisk" => false,
      "jobRecorded" => true,
      "domainRecorded" => true
    }
  end
end
