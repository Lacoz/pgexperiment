defmodule ShopopsJobs.Router do
  use Plug.Router

  alias ShopopsJobs.{Db, Features, Jobs}

  plug(Plug.Logger)
  plug(:match)
  plug(Plug.Parsers, parsers: [:json], json_decoder: Jason)
  plug(:dispatch)

  get "/health" do
    json(conn, 200, %{
      ok: true,
      variant: System.get_env("VARIANT") || "without-pg-durable-elixir"
    })
  end

  get "/features" do
    json(conn, 200, %{features: Features.list()})
  end

  get "/jobs/:id" do
    case Jobs.get(id) do
      nil -> json(conn, 404, %{error: "not found"})
      job -> json(conn, 200, job)
    end
  end

  get "/metrics" do
    case Db.query!(
           "SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1"
         ) do
      %{rows: [[c, o, r]]} -> json(conn, 200, %{customers: c, orders: o, revenue: r})
      _ -> json(conn, 200, %{customers: 0, orders: 0, revenue: 0})
    end
  end

  post "/metrics/refresh" do
    json(conn, 200, Jobs.create("parallel-aggregation"))
  end

  post "/etl/run" do
    json(conn, 200, Jobs.create("etl-pipeline"))
  end

  post "/orders/:id/process" do
    json(conn, 200, Jobs.create("order-processing", %{orderId: id}))
  end

  post "/archive/start" do
    json(conn, 200, Jobs.create("scheduled-archive", %{label: "archive-once"}))
  end

  delete "/archive/:id" do
    Jobs.cancel(id)
    json(conn, 200, %{cancelled: true, id: id})
  end

  post "/approvals" do
    approval_id = "appr-" <> short_id()
    started = Jobs.create("human-approval", %{approvalId: approval_id}, "waiting_signal")
    json(conn, 200, started)
  end

  post "/approvals/:id/signal" do
    decision = Map.get(conn.body_params, "decision", "approved")
    Jobs.signal(id, "approval", %{decision: decision})
    json(conn, 200, %{ok: true})
  end

  post "/routing/evaluate" do
    json(conn, 200, Jobs.create("conditional-branching"))
  end

  post "/quotes/race" do
    json(conn, 200, Jobs.create("race-timeout"))
  end

  post "/jobs/drain" do
    json(conn, 200, Jobs.create("queue-drain-loop"))
  end

  post "/kyc/validate" do
    subject = Map.get(conn.body_params, "subjectId", "subject-ok")
    json(conn, 200, Jobs.create("multi-step-validation", %{subjectId: subject}))
  end

  post "/demo/crash-midway" do
    json(conn, 200, Jobs.create("crash-recovery"))
  end

  post "/reports/build" do
    json(conn, 200, Jobs.create("nested-parallel-sequence"))
  end

  post "/inventory/reserve" do
    json(
      conn,
      200,
      Jobs.create("inventory-reservation", %{
        sku: Map.get(conn.body_params, "sku", "sku-apple"),
        qty: Map.get(conn.body_params, "qty", 1)
      })
    )
  end

  post "/refunds" do
    json(
      conn,
      200,
      Jobs.create("refund-compensation", %{
        orderId: Map.get(conn.body_params, "orderId", "order-1004"),
        failShip: Map.get(conn.body_params, "failShip", true)
      })
    )
  end

  post "/reports/nightly/start" do
    json(conn, 200, Jobs.create("nightly-report-cron"))
  end

  post "/render/start" do
    started = Jobs.create("webhook-callback", %{}, "waiting_signal")
    json(conn, 200, started)
  end

  post "/hooks/complete" do
    job_id = Map.fetch!(conn.body_params, "jobId")
    status = Map.get(conn.body_params, "status", "done")
    Jobs.signal(job_id, "render_complete", %{status: status})
    json(conn, 200, %{ok: true})
  end

  post "/invoices/:id/pdf" do
    json(conn, 200, Jobs.create("app-native-pdf", %{invoiceId: id}))
  end

  post "/enrich/:id" do
    json(conn, 200, Jobs.create("http-enrichment", %{entityId: id}))
  end

  post "/bulk/process" do
    n = Map.get(conn.body_params, "n", 50)
    json(conn, 200, Jobs.create("bulk-per-row", %{n: n}))
  end

  post "/demo/dual-write" do
    json(conn, 200, Jobs.create("dual-write-trap", %{mode: "single-plane"}))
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

  defp short_id do
    :crypto.strong_rand_bytes(4) |> Base.encode16(case: :lower)
  end
end
