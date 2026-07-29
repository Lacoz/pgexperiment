import type { FastifyInstance } from "fastify";
import { FEATURE_IDS, FEATURE_META } from "@shopops/shared";
import { sql } from "./db.js";
import { cancelJob, createJob, getJob, signalJob } from "./jobs.js";

async function startAccepted(
  feature: string,
  payload: Record<string, unknown> = {},
): Promise<{ jobId: string; status: "pending" }> {
  const jobId = await createJob(feature, payload);
  return { jobId, status: "pending" };
}

export async function registerRoutes(app: FastifyInstance) {
  app.get("/health", async () => ({
    ok: true as const,
    variant: process.env.VARIANT ?? "without-pg-durable",
  }));

  app.get("/features", async () => ({
    features: FEATURE_IDS.map((id) => ({
      id,
      title: FEATURE_META[id].title,
      parity: FEATURE_META[id].parity,
    })),
  }));

  app.get<{ Params: { id: string } }>("/jobs/:id", async (req, reply) => {
    const job = await getJob(req.params.id);
    if (!job) return reply.code(404).send({ error: "not found" });
    return {
      id: job.id,
      feature: job.feature,
      status: job.status,
      result: job.result,
      error: job.error,
    };
  });

  app.get("/metrics", async () => {
    const m =
      await sql`SELECT customers, orders, revenue::float8 AS revenue, refreshed_at FROM metrics_snapshot WHERE id = 1`;
    return m[0] ?? { customers: 0, orders: 0, revenue: 0 };
  });

  app.post("/metrics/refresh", async () => startAccepted("parallel-aggregation"));

  app.post("/etl/run", async () => startAccepted("etl-pipeline"));

  app.post<{ Params: { id: string } }>("/orders/:id/process", async (req) =>
    startAccepted("order-processing", { orderId: req.params.id }),
  );

  app.post("/archive/start", async () =>
    startAccepted("scheduled-archive", { label: "archive-once" }),
  );

  app.delete<{ Params: { id: string } }>("/archive/:id", async (req) => {
    await cancelJob(req.params.id);
    return { cancelled: true, id: req.params.id };
  });

  app.post("/approvals", async () => {
    const approvalId = `appr-${crypto.randomUUID().slice(0, 8)}`;
    const started = await startAccepted("human-approval", { approvalId });
    await sql`
      UPDATE job_queue
      SET result = ${sql.json({ waiting: true, approvalId } as never)}, updated_at = now()
      WHERE id = ${started.jobId}
    `;
    return started;
  });

  app.post<{ Params: { id: string }; Body: { decision: string } }>(
    "/approvals/:id/signal",
    async (req) => {
      await signalJob(req.params.id, "approval", { decision: req.body.decision });
      return { ok: true };
    },
  );

  app.post("/routing/evaluate", async () => startAccepted("conditional-branching"));

  app.post("/quotes/race", async () => startAccepted("race-timeout"));

  app.post("/jobs/drain", async () => startAccepted("queue-drain-loop"));

  app.post<{ Body: { subjectId?: string } }>("/kyc/validate", async (req) =>
    startAccepted("multi-step-validation", {
      subjectId: req.body?.subjectId ?? "subject-ok",
    }),
  );

  app.post("/demo/crash-midway", async () => {
    const id = `crash-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted("crash-recovery", { crashId: id });
  });

  app.post("/reports/build", async () => startAccepted("nested-parallel-sequence"));

  app.post<{ Body: { sku?: string; qty?: number } }>("/inventory/reserve", async (req) =>
    startAccepted("inventory-reservation", {
      sku: req.body?.sku ?? "sku-apple",
      qty: Number(req.body?.qty ?? 1),
    }),
  );

  app.post<{ Body: { orderId?: string; failShip?: boolean } }>("/refunds", async (req) => {
    const refundId = `ref-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted("refund-compensation", {
      orderId: req.body?.orderId ?? "order-1004",
      failShip: req.body?.failShip !== false,
      refundId,
    });
  });

  app.post("/reports/nightly/start", async () => startAccepted("nightly-report-cron"));

  app.post("/render/start", async () => startAccepted("webhook-callback"));

  app.post<{ Body: { jobId: string; status: string } }>("/hooks/complete", async (req) => {
    await signalJob(req.body.jobId, "render_complete", { status: req.body.status });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/invoices/:id/pdf", async (req) =>
    startAccepted("app-native-pdf", { invoiceId: req.params.id }),
  );

  app.post<{ Params: { id: string } }>("/enrich/:id", async (req) =>
    startAccepted("http-enrichment", { entityId: req.params.id }),
  );

  app.post<{ Body: { n?: number } }>("/bulk/process", async (req) => {
    const n = Math.min(Number(req.body?.n ?? 50), 200);
    const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
    await sql`
      INSERT INTO bulk_items (batch_id, status)
      SELECT ${batchId}, 'pending' FROM generate_series(1, ${n})
    `;
    return startAccepted("bulk-per-row", { batchId });
  });

  app.post<{ Body: { mode?: string } }>("/demo/dual-write", async (req) => {
    const id = `dw-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted("dual-write-trap", {
      id,
      mode: req.body?.mode ?? "single-plane",
    });
  });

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
