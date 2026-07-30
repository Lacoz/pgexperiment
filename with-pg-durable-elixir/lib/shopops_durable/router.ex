defmodule ShopopsDurable.Router do
  use Plug.Router

  alias ShopopsDurable.{Db, Durable, Features}

  plug(Plug.Logger)
  plug(:match)
  plug(Plug.Parsers, parsers: [:json], json_decoder: Jason)
  plug(:dispatch)

  get "/health" do
    json(conn, 200, %{
      ok: true,
      variant: System.get_env("VARIANT") || "with-pg-durable-elixir"
    })
  end

  get "/features" do
    json(conn, 200, %{features: Features.list()})
  end

  get "/jobs/:id" do
    case Durable.get_job(id) do
      nil -> json(conn, 404, %{error: "not found"})
      job -> json(conn, 200, job)
    end
  end

  get "/metrics" do
    %{rows: rows, columns: cols} =
      Db.query!(
        "SELECT customers, orders, revenue::float8 AS revenue, refreshed_at FROM metrics_snapshot WHERE id = 1"
      )

    body =
      case rows do
        [row] -> Enum.zip(Enum.map(cols, &to_string/1), row) |> Map.new()
        _ -> %{customers: 0, orders: 0, revenue: 0}
      end

    json(conn, 200, body)
  end

  post "/metrics/refresh" do
    fut = """
    ('SELECT count(*)::int AS c FROM customers' & 'SELECT count(*)::int AS c FROM orders' & 'SELECT coalesce(sum(total),0)::float8 AS c FROM orders')
     ~> $$UPDATE metrics_snapshot SET customers = (SELECT count(*)::int FROM customers), orders = (SELECT count(*)::int FROM orders), revenue = (SELECT coalesce(sum(total),0) FROM orders), refreshed_at = now() WHERE id = 1$$
     ~> $$REFRESH MATERIALIZED VIEW metrics_dashboard$$
     ~> $$SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1$$
    """

    json(conn, 200, Durable.start!(fut, "parallel-aggregation"))
  end

  post "/etl/run" do
    fut = """
    $$INSERT INTO staging_orders (raw) SELECT jsonb_build_object('order_id', id, 'total', total) FROM orders WHERE status = 'pending' LIMIT 5$$
     ~> $$INSERT INTO transformed_orders (order_id, payload) SELECT raw->>'order_id', raw FROM staging_orders WHERE processed = false$$
     ~> $$UPDATE staging_orders SET processed = true WHERE processed = false$$
     ~> $$SELECT jsonb_build_object('staged', (SELECT count(*)::int FROM staging_orders), 'transformed', (SELECT count(*)::int FROM transformed_orders), 'loaded', (SELECT count(*)::int FROM transformed_orders))$$
    """

    json(conn, 200, Durable.start!(fut, "etl-pipeline"))
  end

  post "/orders/:id/process" do
    oid = sanitize(id)

    fut = """
    $$SELECT id FROM orders WHERE id = '#{oid}'$$ |=> 'oid'
     ~> $$UPDATE orders SET status = 'validated' WHERE id = '#{oid}'$$
     ~> $$UPDATE orders SET status = 'fulfilled' WHERE id = '#{oid}'$$
     ~> $$SELECT jsonb_build_object('orderId', '#{oid}', 'status', 'fulfilled')$$
    """

    json(conn, 200, Durable.start!(fut, "order-processing"))
  end

  post "/archive/start" do
    fut = """
    $$UPDATE orders SET archived_at = now(), status = 'archived' WHERE archived_at IS NULL AND created_at < now() - interval '30 days'$$
     ~> $$SELECT jsonb_build_object('started', true, 'label', 'archive-once')$$
    """

    json(conn, 200, Durable.start!(fut, "scheduled-archive", "archive-once"))
  end

  delete "/archive/:id" do
    Durable.cancel!(id, "archive cancelled")
    json(conn, 200, %{cancelled: true, id: id})
  end

  post "/approvals" do
    approval_id = "appr-" <> short_id()

    fut = """
    $$SELECT '#{approval_id}' AS approval_id$$ |=> 'appr'
     ~> df.wait_for_signal('approval', 3600) |=> 'sig'
     ~> df.if(
          $$SELECT coalesce(($sig::jsonb->'data'->>'decision'), '') = 'approved'$$,
          $$SELECT jsonb_build_object('decision','approved','approvalId','#{approval_id}')$$,
          $$SELECT jsonb_build_object('decision','rejected','approvalId','#{approval_id}')$$
        )
    """

    started = Durable.start!(fut, "human-approval")

    Db.query!(
      "UPDATE api_jobs SET result = $2::jsonb WHERE id = $1",
      [started.jobId, Jason.encode!(%{waiting: true, approvalId: approval_id})]
    )

    json(conn, 200, started)
  end

  post "/approvals/:id/signal" do
    decision = Map.get(conn.body_params, "decision", "approved")
    Durable.signal!(id, "approval", %{decision: decision})
    json(conn, 200, %{ok: true})
  end

  post "/routing/evaluate" do
    fut = """
    df.if(
      $$SELECT count(*) > 0 FROM orders WHERE status = 'pending'$$,
      $$SELECT jsonb_build_object('branch','process','pendingCount', (SELECT count(*)::int FROM orders WHERE status = 'pending'))$$,
      $$SELECT jsonb_build_object('branch','skip','pendingCount', 0)$$
    )
    """

    json(conn, 200, Durable.start!(fut, "conditional-branching"))
  end

  post "/quotes/race" do
    fut = "('SELECT jsonb_build_object(''winner'', ''fast'')' | df.sleep(30))"
    json(conn, 200, Durable.start!(fut, "race-timeout"))
  end

  post "/jobs/drain" do
    fut = """
    df.loop(
      $$UPDATE work_queue SET status = 'done', processed_at = now() WHERE id = (SELECT id FROM work_queue WHERE status = 'pending' ORDER BY id LIMIT 1)$$,
      $$SELECT count(*) > 0 FROM work_queue WHERE status = 'pending'$$
    )
    ~> $$SELECT jsonb_build_object('processed', (SELECT count(*)::int FROM work_queue WHERE status = 'done'))$$
    """

    json(conn, 200, Durable.start!(fut, "queue-drain-loop"))
  end

  post "/kyc/validate" do
    subject = sanitize(Map.get(conn.body_params, "subjectId", "subject-ok"))

    fut = """
    $$SELECT schema_ok FROM kyc_subjects WHERE id = '#{subject}'$$
     ~> $$SELECT rules_ok FROM kyc_subjects WHERE id = '#{subject}'$$
     ~> $$SELECT jsonb_build_object('valid', (SELECT schema_ok AND rules_ok FROM kyc_subjects WHERE id = '#{subject}'), 'checks', ARRAY['schema','rules'])$$
    """

    json(conn, 200, Durable.start!(fut, "multi-step-validation"))
  end

  post "/demo/crash-midway" do
    cid = "crash-" <> short_id()

    fut = """
    $$INSERT INTO crash_demo (id, step, done) VALUES ('#{cid}', 1, false) ON CONFLICT (id) DO UPDATE SET step = 1$$
     ~> df.sleep(2)
     ~> $$UPDATE crash_demo SET step = 2 WHERE id = '#{cid}'$$
     ~> df.sleep(1)
     ~> $$UPDATE crash_demo SET step = 3, done = true WHERE id = '#{cid}'$$
     ~> $$SELECT jsonb_build_object('checkpoint','done','stepsCompleted', 3)$$
    """

    json(conn, 200, Durable.start!(fut, "crash-recovery"))
  end

  post "/reports/build" do
    fut = """
    ('SELECT 1 AS section' & 'SELECT 2 AS section' & 'SELECT 3 AS section')
     ~> $$INSERT INTO reports (id, kind, payload) VALUES ('report-' || substr(md5(random()::text),1,8), 'nested', '{"sections":3}'::jsonb)$$
     ~> $$SELECT jsonb_build_object('sections', 3, 'assembled', true)$$
    """

    json(conn, 200, Durable.start!(fut, "nested-parallel-sequence"))
  end

  post "/inventory/reserve" do
    sku = sanitize(Map.get(conn.body_params, "sku", "sku-apple"))
    qty = Map.get(conn.body_params, "qty", 1)

    fut = """
    $$WITH locked AS (SELECT pg_advisory_xact_lock(hashtext('#{sku}')) AS ok),
          upd AS (UPDATE products SET stock = stock - #{qty} WHERE sku = '#{sku}' AND stock >= #{qty} RETURNING sku),
          ins AS (INSERT INTO inventory_reservations (sku, qty) SELECT '#{sku}', #{qty} RETURNING sku, qty)
       SELECT jsonb_build_object('sku','#{sku}','reserved',#{qty},'ok', true) FROM locked, upd, ins$$
    """

    json(conn, 200, Durable.start!(fut, "inventory-reservation"))
  end

  post "/refunds" do
    order_id = sanitize(Map.get(conn.body_params, "orderId", "order-1004"))
    fail_ship = Map.get(conn.body_params, "failShip", true) != false
    refund_id = "ref-" <> short_id()

    fut = """
    $$INSERT INTO refunds (id, order_id, status) VALUES ('#{refund_id}', '#{order_id}', 'charged')$$
     ~> df.if(
          $$SELECT #{if fail_ship, do: "true", else: "false"}$$,
          $$UPDATE refunds SET status = 'compensated', compensated = true WHERE id = '#{refund_id}' RETURNING jsonb_build_object('refundId','#{refund_id}','compensated', true, 'finalStatus', 'compensated') AS result$$,
          $$UPDATE refunds SET status = 'refunded' WHERE id = '#{refund_id}' RETURNING jsonb_build_object('refundId','#{refund_id}','compensated', false, 'finalStatus', 'refunded') AS result$$
        )
    """

    json(conn, 200, Durable.start!(fut, "refund-compensation"))
  end

  post "/reports/nightly/start" do
    fut = """
    $$INSERT INTO reports (id, kind, payload) SELECT 'nightly-' || substr(md5(random()::text),1,8), 'nightly', jsonb_build_object('orderCount', count(*)) FROM orders$$
     ~> $$SELECT jsonb_build_object('reportReady', true, 'orderCount', (SELECT count(*)::int FROM orders))$$
    """

    json(conn, 200, Durable.start!(fut, "nightly-report-cron"))
  end

  post "/render/start" do
    fut = """
    df.wait_for_signal('render_complete', 3600) |=> 'sig'
     ~> $$SELECT jsonb_build_object('renderStatus', coalesce(($sig::jsonb->'data'->>'status'),'done'))$$
    """

    json(conn, 200, Durable.start!(fut, "webhook-callback"))
  end

  post "/hooks/complete" do
    job_id = Map.fetch!(conn.body_params, "jobId")
    status = Map.get(conn.body_params, "status", "done")
    Durable.signal!(job_id, "render_complete", %{status: status})
    json(conn, 200, %{ok: true})
  end

  post "/invoices/:id/pdf" do
    iid = sanitize(id)

    fut = """
    $$INSERT INTO invoices (id, artifact, engine) VALUES ('#{iid}', 'sql://invoice/#{iid}.pdf', 'sql-stub') ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'sql-stub'$$
     ~> $$SELECT jsonb_build_object('invoiceId','#{iid}','artifact','sql://invoice/#{iid}.pdf','engine','sql-stub')$$
    """

    json(conn, 200, Durable.start!(fut, "app-native-pdf"))
  end

  post "/enrich/:id" do
    eid = sanitize(id)
    enricher = sanitize(System.get_env("ENRICHER_URL") || "")

    fut = """
    $$INSERT INTO enrichments (entity_id, enriched, source, payload) VALUES ('#{eid}', true, 'blocked', jsonb_build_object('note','df.http allowlist','enricher','#{enricher}')) ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = 'blocked'$$
     ~> $$SELECT jsonb_build_object('entityId','#{eid}','enriched', true, 'source', 'blocked')$$
    """

    json(conn, 200, Durable.start!(fut, "http-enrichment"))
  end

  post "/bulk/process" do
    n = min(Map.get(conn.body_params, "n", 50), 200)
    batch_id = "batch-" <> short_id()

    Db.query!(
      "INSERT INTO bulk_items (batch_id, status) SELECT $1, 'pending' FROM generate_series(1, $2)",
      [batch_id, n]
    )

    fut = """
    df.loop(
      $$UPDATE bulk_items SET status = 'done' WHERE id = (SELECT id FROM bulk_items WHERE batch_id = '#{batch_id}' AND status = 'pending' ORDER BY id LIMIT 1)$$,
      $$SELECT count(*) > 0 FROM bulk_items WHERE batch_id = '#{batch_id}' AND status = 'pending'$$
    )
    ~> $$SELECT jsonb_build_object('requested', (SELECT count(*)::int FROM bulk_items WHERE batch_id = '#{batch_id}'), 'completed', (SELECT count(*)::int FROM bulk_items WHERE batch_id = '#{batch_id}' AND status = 'done'))$$
    """

    json(conn, 200, Durable.start!(fut, "bulk-per-row"))
  end

  post "/demo/dual-write" do
    dw = "dw-" <> short_id()

    fut = """
    $$INSERT INTO dual_write_domain (id, note) VALUES ('#{dw}', 'single-plane')$$
     ~> $$SELECT jsonb_build_object('mode', 'single-plane', 'orphanRisk', false, 'jobRecorded', true, 'domainRecorded', true)$$
    """

    json(conn, 200, Durable.start!(fut, "dual-write-trap"))
  end

  post "/cart/add" do
    cart_id = Map.get(conn.body_params, "cartId", "cart-demo")
    sku = Map.get(conn.body_params, "sku", "sku-apple")
    Db.query!("INSERT INTO carts (id) VALUES ($1) ON CONFLICT DO NOTHING", [cart_id])
    Db.query!("INSERT INTO cart_items (cart_id, sku, qty) VALUES ($1, $2, 1)", [cart_id, sku])
    %{rows: [[count]]} = Db.query!("SELECT count(*)::int FROM cart_items WHERE cart_id = $1", [cart_id])

    json(conn, 200, %{cartId: cart_id, itemCount: count, path: "sync"})
  end

  match _ do
    json(conn, 404, %{error: "no route"})
  end

  defp json(conn, status, body) do
    conn
    |> put_resp_content_type("application/json")
    |> send_resp(status, Jason.encode!(body))
  end

  defp sanitize(s) when is_binary(s), do: String.replace(s, "'", "")
  defp sanitize(_), do: ""

  defp short_id do
    :crypto.strong_rand_bytes(4) |> Base.encode16(case: :lower)
  end
end
