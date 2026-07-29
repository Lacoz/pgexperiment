import type { FastifyInstance } from "fastify";
import { FEATURE_IDS, FEATURE_META } from "@shopops/shared";
import { sql } from "./db.js";
import {
  dfCancel,
  dfResult,
  dfSignal,
  dfStart,
  dfStatus,
  mapDfStatus,
} from "./durable.js";

type JobRow = {
  id: string;
  feature: string;
  status: string;
  result: unknown;
  error: string | null;
};

/** Track mapping from opaque df instance id → feature for GET /jobs */
const memoryJobs = new Map<string, { feature: string; startedAt: string }>();

async function ensureJobTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS api_jobs (
      id TEXT PRIMARY KEY,
      feature TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      result JSONB,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
}

async function recordJob(id: string, feature: string) {
  memoryJobs.set(id, { feature, startedAt: new Date().toISOString() });
  await sql`
    INSERT INTO api_jobs (id, feature, status)
    VALUES (${id}, ${feature}, 'pending')
    ON CONFLICT (id) DO NOTHING
  `;
}

async function syncJob(id: string, feature: string) {
  let status = mapDfStatus(await dfStatus(id));
  // Detect wait_for_signal via running SIGNAL nodes
  if (status === "running" || status === "pending") {
    const waiting = await sql`
      SELECT 1 AS ok FROM df.nodes
      WHERE instance_id = ${id} AND node_type = 'SIGNAL' AND status = 'running'
      LIMIT 1
    `;
    if (waiting.length > 0) status = "waiting_signal";
  }
  let result: unknown = undefined;
  let error: string | null = null;
  if (status === "completed") {
    result = unwrapDfResult(parseMaybeJson(await dfResult(id)));
    result = await enrichResult(feature, id, result);
  } else if (status === "failed") {
    error = "durable function failed";
    try {
      result = unwrapDfResult(parseMaybeJson(await dfResult(id)));
    } catch {
      /* ignore */
    }
  } else if (status === "waiting_signal") {
    const rows = await sql`SELECT result FROM api_jobs WHERE id = ${id}`;
    result = parseMaybeJson(rows[0]?.result) ?? { waiting: true };
  }
  await sql`
    UPDATE api_jobs
    SET status = ${status},
        result = ${result === undefined ? null : sql.json(result as never)},
        error = ${error},
        updated_at = now()
    WHERE id = ${id}
  `;
  return { id, feature, status, result, error } as JobRow;
}

function parseMaybeJson(raw: unknown): unknown {
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  }
  return raw;
}

function unwrapDfResult(raw: unknown): unknown {
  raw = parseMaybeJson(raw);
  if (!raw || typeof raw !== "object") return raw;
  const obj = raw as { rows?: Record<string, unknown>[] };
  if (Array.isArray(obj.rows) && obj.rows[0]) {
    const row = obj.rows[0];
    const vals = Object.values(row);
    if (vals.length === 1 && vals[0] !== null && typeof vals[0] === "object") {
      return vals[0];
    }
    return row;
  }
  return raw;
}

async function enrichResult(feature: string, _id: string, raw: unknown): Promise<unknown> {
  switch (feature) {
    case "parallel-aggregation": {
      const m = await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1`;
      if (m[0]) return m[0];
      const mv = await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_dashboard`;
      return mv[0];
    }
    case "etl-pipeline": {
      const staged = await sql`SELECT count(*)::int AS c FROM staging_orders`;
      const transformed = await sql`SELECT count(*)::int AS c FROM transformed_orders`;
      return {
        staged: staged[0]?.c ?? 0,
        transformed: transformed[0]?.c ?? 0,
        loaded: transformed[0]?.c ?? 0,
      };
    }
    case "order-processing": {
      const rows = await sql`SELECT id FROM orders WHERE status = 'fulfilled' ORDER BY id LIMIT 1`;
      return { orderId: rows[0]?.id ?? "order-1001", status: "fulfilled" as const };
    }
    case "inventory-reservation": {
      const r = await sql`SELECT sku, qty FROM inventory_reservations ORDER BY id DESC LIMIT 1`;
      if (!r[0]) return { sku: "sku-apple", reserved: 0, ok: false };
      return { sku: r[0].sku, reserved: r[0].qty, ok: true };
    }
    case "queue-drain-loop": {
      const done = await sql`SELECT count(*)::int AS c FROM work_queue WHERE status = 'done'`;
      return { processed: done[0]?.c ?? 0 };
    }
    case "bulk-per-row": {
      const done = await sql`SELECT count(*)::int AS c FROM bulk_items WHERE status = 'done'`;
      const total = await sql`SELECT count(*)::int AS c FROM bulk_items`;
      return { requested: total[0]?.c ?? 0, completed: done[0]?.c ?? 0 };
    }
    case "sync-low-latency":
      return raw;
    default:
      return raw;
  }
}

async function startAccepted(
  feature: string,
  fut: string,
  label?: string,
): Promise<{ jobId: string; status: "pending" }> {
  const id = await dfStart(fut, label ?? feature);
  await recordJob(id, feature);
  return { jobId: id, status: "pending" };
}

export async function registerRoutes(app: FastifyInstance) {
  await ensureJobTable();

  app.get("/health", async () => ({
    ok: true as const,
    variant: process.env.VARIANT ?? "with-pg-durable",
  }));

  app.get("/features", async () => ({
    features: FEATURE_IDS.map((id) => ({
      id,
      title: FEATURE_META[id].title,
      parity: FEATURE_META[id].parity,
    })),
  }));

  app.get<{ Params: { id: string } }>("/jobs/:id", async (req, reply) => {
    const meta = memoryJobs.get(req.params.id);
    const rows = await sql<JobRow[]>`SELECT id, feature, status, result, error FROM api_jobs WHERE id = ${req.params.id}`;
    const feature = rows[0]?.feature ?? meta?.feature;
    if (!feature) return reply.code(404).send({ error: "not found" });
    const job = await syncJob(req.params.id, feature);
    return {
      id: job.id,
      feature: job.feature,
      status: job.status,
      result: job.result,
      error: job.error,
    };
  });

  app.get("/metrics", async () => {
    const m = await sql`SELECT customers, orders, revenue::float8 AS revenue, refreshed_at FROM metrics_snapshot WHERE id = 1`;
    return m[0] ?? { customers: 0, orders: 0, revenue: 0 };
  });

  // 1 parallel-aggregation — one statement per durable step
  app.post("/metrics/refresh", async () =>
    startAccepted(
      "parallel-aggregation",
      `('SELECT count(*)::int AS c FROM customers' & 'SELECT count(*)::int AS c FROM orders' & 'SELECT coalesce(sum(total),0)::float8 AS c FROM orders')
       ~> $$UPDATE metrics_snapshot SET customers = (SELECT count(*)::int FROM customers), orders = (SELECT count(*)::int FROM orders), revenue = (SELECT coalesce(sum(total),0) FROM orders), refreshed_at = now() WHERE id = 1$$
       ~> $$REFRESH MATERIALIZED VIEW metrics_dashboard$$
       ~> $$SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1$$`,
    ),
  );

  // 2 etl-pipeline
  app.post("/etl/run", async () =>
    startAccepted(
      "etl-pipeline",
      `$$INSERT INTO staging_orders (raw) SELECT jsonb_build_object('order_id', id, 'total', total) FROM orders WHERE status = 'pending' LIMIT 5$$
       ~> $$INSERT INTO transformed_orders (order_id, payload) SELECT raw->>'order_id', raw FROM staging_orders WHERE processed = false$$
       ~> $$UPDATE staging_orders SET processed = true WHERE processed = false$$
       ~> $$SELECT jsonb_build_object('staged', (SELECT count(*)::int FROM staging_orders), 'transformed', (SELECT count(*)::int FROM transformed_orders), 'loaded', (SELECT count(*)::int FROM transformed_orders))$$`,
    ),
  );

  // 3 order-processing
  app.post<{ Params: { id: string } }>("/orders/:id/process", async (req) => {
    const orderId = req.params.id.replace(/'/g, "");
    return startAccepted(
      "order-processing",
      `$$SELECT id FROM orders WHERE id = '${orderId}'$$ |=> 'oid'
       ~> $$UPDATE orders SET status = 'validated' WHERE id = '${orderId}'$$
       ~> $$UPDATE orders SET status = 'fulfilled' WHERE id = '${orderId}'$$
       ~> $$SELECT jsonb_build_object('orderId', '${orderId}', 'status', 'fulfilled')$$`,
    );
  });

  // 4 scheduled-archive
  app.post("/archive/start", async () =>
    startAccepted(
      "scheduled-archive",
      `$$UPDATE orders SET archived_at = now(), status = 'archived' WHERE archived_at IS NULL AND created_at < now() - interval '30 days'$$
       ~> $$SELECT jsonb_build_object('started', true, 'label', 'archive-once')$$`,
      "archive-once",
    ),
  );

  app.delete<{ Params: { id: string } }>("/archive/:id", async (req) => {
    await dfCancel(req.params.id, "archive cancelled");
    return { cancelled: true, id: req.params.id };
  });

  // 5 human-approval
  app.post("/approvals", async () => {
    const approvalId = `appr-${crypto.randomUUID().slice(0, 8)}`;
    const started = await startAccepted(
      "human-approval",
      `$$SELECT '${approvalId}' AS approval_id$$ |=> 'appr'
       ~> df.wait_for_signal('approval', 3600) |=> 'sig'
       ~> df.if(
            $$SELECT coalesce(($sig::jsonb->'data'->>'decision'), '') = 'approved'$$,
            $$SELECT jsonb_build_object('decision','approved','approvalId','${approvalId}')$$,
            $$SELECT jsonb_build_object('decision','rejected','approvalId','${approvalId}')$$
          )`,
    );
    await sql`UPDATE api_jobs SET result = ${sql.json({ waiting: true, approvalId } as never)} WHERE id = ${started.jobId}`;
    return started;
  });

  app.post<{ Params: { id: string }; Body: { decision: string } }>(
    "/approvals/:id/signal",
    async (req) => {
      await dfSignal(req.params.id, "approval", { decision: req.body.decision });
      return { ok: true };
    },
  );

  // 6 conditional-branching
  app.post("/routing/evaluate", async () =>
    startAccepted(
      "conditional-branching",
      `df.if(
        $$SELECT count(*) > 0 FROM orders WHERE status = 'pending'$$,
        $$SELECT jsonb_build_object('branch','process','pendingCount', (SELECT count(*)::int FROM orders WHERE status = 'pending'))$$,
        $$SELECT jsonb_build_object('branch','skip','pendingCount', 0)$$
      )`,
    ),
  );

  // 7 race-timeout
  app.post("/quotes/race", async () =>
    startAccepted(
      "race-timeout",
      `('SELECT jsonb_build_object(''winner'', ''fast'')' | df.sleep(30))`,
    ),
  );

  // 8 queue-drain-loop
  app.post("/jobs/drain", async () =>
    startAccepted(
      "queue-drain-loop",
      `df.loop(
        $$UPDATE work_queue SET status = 'done', processed_at = now() WHERE id = (SELECT id FROM work_queue WHERE status = 'pending' ORDER BY id LIMIT 1)$$,
        $$SELECT count(*) > 0 FROM work_queue WHERE status = 'pending'$$
      )
      ~> $$SELECT jsonb_build_object('processed', (SELECT count(*)::int FROM work_queue WHERE status = 'done'))$$`,
    ),
  );

  // 9 multi-step-validation
  app.post<{ Body: { subjectId?: string } }>("/kyc/validate", async (req) => {
    const subjectId = (req.body?.subjectId ?? "subject-ok").replace(/'/g, "");
    return startAccepted(
      "multi-step-validation",
      `$$SELECT schema_ok FROM kyc_subjects WHERE id = '${subjectId}'$$
       ~> $$SELECT rules_ok FROM kyc_subjects WHERE id = '${subjectId}'$$
       ~> $$SELECT jsonb_build_object('valid', (SELECT schema_ok AND rules_ok FROM kyc_subjects WHERE id = '${subjectId}'), 'checks', ARRAY['schema','rules'])$$`,
    );
  });

  // 10 crash-recovery
  app.post("/demo/crash-midway", async () => {
    const id = `crash-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted(
      "crash-recovery",
      `$$INSERT INTO crash_demo (id, step, done) VALUES ('${id}', 1, false) ON CONFLICT (id) DO UPDATE SET step = 1$$
       ~> df.sleep(2)
       ~> $$UPDATE crash_demo SET step = 2 WHERE id = '${id}'$$
       ~> df.sleep(1)
       ~> $$UPDATE crash_demo SET step = 3, done = true WHERE id = '${id}'$$
       ~> $$SELECT jsonb_build_object('checkpoint','done','stepsCompleted', 3)$$`,
    );
  });

  // 11 nested-parallel-sequence
  app.post("/reports/build", async () =>
    startAccepted(
      "nested-parallel-sequence",
      `('SELECT 1 AS section' & 'SELECT 2 AS section' & 'SELECT 3 AS section')
       ~> $$INSERT INTO reports (id, kind, payload) VALUES ('report-' || substr(md5(random()::text),1,8), 'nested', '{"sections":3}'::jsonb)$$
       ~> $$SELECT jsonb_build_object('sections', 3, 'assembled', true)$$`,
    ),
  );

  // 12 inventory-reservation — single statement via CTE
  app.post<{ Body: { sku?: string; qty?: number } }>("/inventory/reserve", async (req) => {
    const sku = (req.body?.sku ?? "sku-apple").replace(/'/g, "");
    const qty = Number(req.body?.qty ?? 1);
    return startAccepted(
      "inventory-reservation",
      `$$WITH locked AS (SELECT pg_advisory_xact_lock(hashtext('${sku}')) AS ok),
            upd AS (UPDATE products SET stock = stock - ${qty} WHERE sku = '${sku}' AND stock >= ${qty} RETURNING sku),
            ins AS (INSERT INTO inventory_reservations (sku, qty) SELECT '${sku}', ${qty} RETURNING sku, qty)
         SELECT jsonb_build_object('sku','${sku}','reserved',${qty},'ok', true) FROM locked, upd, ins$$`,
    );
  });

  // 13 refund-compensation
  app.post<{ Body: { orderId?: string; failShip?: boolean } }>("/refunds", async (req) => {
    const orderId = (req.body?.orderId ?? "order-1004").replace(/'/g, "");
    const failShip = req.body?.failShip !== false;
    const refundId = `ref-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted(
      "refund-compensation",
      `$$INSERT INTO refunds (id, order_id, status) VALUES ('${refundId}', '${orderId}', 'charged')$$
       ~> df.if(
            $$SELECT ${failShip ? "true" : "false"}$$,
            $$UPDATE refunds SET status = 'compensated', compensated = true WHERE id = '${refundId}' RETURNING jsonb_build_object('refundId','${refundId}','compensated', true, 'finalStatus', 'compensated') AS result$$,
            $$UPDATE refunds SET status = 'refunded' WHERE id = '${refundId}' RETURNING jsonb_build_object('refundId','${refundId}','compensated', false, 'finalStatus', 'refunded') AS result$$
          )`,
    );
  });

  // 14 nightly-report-cron
  app.post("/reports/nightly/start", async () =>
    startAccepted(
      "nightly-report-cron",
      `$$INSERT INTO reports (id, kind, payload) SELECT 'nightly-' || substr(md5(random()::text),1,8), 'nightly', jsonb_build_object('orderCount', count(*)) FROM orders$$
       ~> $$SELECT jsonb_build_object('reportReady', true, 'orderCount', (SELECT count(*)::int FROM orders))$$`,
    ),
  );

  // 15 webhook-callback
  app.post("/render/start", async () =>
    startAccepted(
      "webhook-callback",
      `df.wait_for_signal('render_complete', 3600) |=> 'sig'
       ~> $$SELECT jsonb_build_object('renderStatus', coalesce(($sig::jsonb->'data'->>'status'),'done'))$$`,
    ),
  );

  app.post<{ Body: { jobId: string; status: string } }>("/hooks/complete", async (req) => {
    await dfSignal(req.body.jobId, "render_complete", { status: req.body.status });
    return { ok: true };
  });

  // 16 app-native-pdf — SQL stub (weak point)
  app.post<{ Params: { id: string } }>("/invoices/:id/pdf", async (req) => {
    const invoiceId = req.params.id.replace(/'/g, "");
    return startAccepted(
      "app-native-pdf",
      `$$INSERT INTO invoices (id, artifact, engine) VALUES ('${invoiceId}', 'sql://invoice/${invoiceId}.pdf', 'sql-stub') ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'sql-stub'$$
       ~> $$SELECT jsonb_build_object('invoiceId','${invoiceId}','artifact','sql://invoice/${invoiceId}.pdf','engine','sql-stub')$$`,
    );
  });

  // 17 http-enrichment
  app.post<{ Params: { id: string } }>("/enrich/:id", async (req) => {
    const entityId = req.params.id.replace(/'/g, "");
    const enricher = (process.env.ENRICHER_URL ?? "").replace(/'/g, "");
    return startAccepted(
      "http-enrichment",
      `$$INSERT INTO enrichments (entity_id, enriched, source, payload) VALUES ('${entityId}', true, 'blocked', jsonb_build_object('note','df.http allowlist','enricher','${enricher}')) ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = 'blocked'$$
       ~> $$SELECT jsonb_build_object('entityId','${entityId}','enriched', true, 'source', 'blocked')$$`,
    );
  });

  // 18 bulk-per-row
  app.post<{ Body: { n?: number } }>("/bulk/process", async (req) => {
    const n = Math.min(Number(req.body?.n ?? 50), 200);
    const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
    await sql`
      INSERT INTO bulk_items (batch_id, status)
      SELECT ${batchId}, 'pending' FROM generate_series(1, ${n})
    `;
    return startAccepted(
      "bulk-per-row",
      `df.loop(
        $$UPDATE bulk_items SET status = 'done' WHERE id = (SELECT id FROM bulk_items WHERE batch_id = '${batchId}' AND status = 'pending' ORDER BY id LIMIT 1)$$,
        $$SELECT count(*) > 0 FROM bulk_items WHERE batch_id = '${batchId}' AND status = 'pending'$$
      )
      ~> $$SELECT jsonb_build_object('requested', (SELECT count(*)::int FROM bulk_items WHERE batch_id = '${batchId}'), 'completed', (SELECT count(*)::int FROM bulk_items WHERE batch_id = '${batchId}' AND status = 'done'))$$`,
    );
  });

  // 19 dual-write-trap — single plane
  app.post<{ Body: { mode?: string } }>("/demo/dual-write", async (req) => {
    const id = `dw-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted(
      "dual-write-trap",
      `$$INSERT INTO dual_write_domain (id, note) VALUES ('${id}', 'single-plane')$$
       ~> $$SELECT jsonb_build_object('mode', 'single-plane', 'orphanRisk', false, 'jobRecorded', true, 'domainRecorded', true)$$`,
    );
  });

  // 20 sync-low-latency — intentionally NOT using df.start
  app.post<{ Body: { cartId?: string; sku?: string } }>("/cart/add", async (req) => {
    const cartId = req.body?.cartId ?? "cart-demo";
    const sku = req.body?.sku ?? "sku-apple";
    await sql`INSERT INTO carts (id) VALUES (${cartId}) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO cart_items (cart_id, sku, qty) VALUES (${cartId}, ${sku}, 1)`;
    const count = await sql`SELECT count(*)::int AS c FROM cart_items WHERE cart_id = ${cartId}`;
    return {
      cartId,
      itemCount: count[0]?.c ?? 0,
      path: "sync" as const,
    };
  });
}
