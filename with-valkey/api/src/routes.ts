import type { FastifyInstance } from "fastify";
import type { FeatureId } from "@shopops/shared/schemas/features.js";
import { FEATURE_IDS, FEATURE_META } from "@shopops/shared/schemas/features.js";
import { sql } from "./db.js";
import { cancelJob, createJob, getJob, patchJob, signalJob } from "./jobs.js";

async function startAccepted(
  feature: FeatureId,
  payload: Record<string, unknown> = {},
): Promise<{ jobId: string; status: "pending" }> {
  const jobId = await createJob(feature, payload);
  return { jobId, status: "pending" };
}

export async function registerRoutes(app: FastifyInstance) {
  app.get("/health", async () => ({
    ok: true as const,
    variant: process.env.VARIANT ?? "with-valkey",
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
      id: req.params.id,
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

  // 1 parallel-aggregation
  app.post("/metrics/refresh", async () => startAccepted("parallel-aggregation"));

  // 2 etl-pipeline
  app.post("/etl/run", async () => startAccepted("etl-pipeline"));

  // 3 order-processing
  app.post<{ Params: { id: string } }>("/orders/:id/process", async (req) =>
    startAccepted("order-processing", { orderId: req.params.id }),
  );

  // 4 scheduled-archive
  app.post("/archive/start", async () =>
    startAccepted("scheduled-archive", { label: "archive-once" }),
  );

  app.delete<{ Params: { id: string } }>("/archive/:id", async (req) => {
    await cancelJob(req.params.id);
    return { cancelled: true, id: req.params.id };
  });

  // 5 human-approval
  app.post("/approvals", async () => {
    const approvalId = `appr-${crypto.randomUUID().slice(0, 8)}`;
    const started = await startAccepted("human-approval", { approvalId });
    await patchJob(started.jobId, {
      status: "waiting_signal",
      result: { waiting: true, approvalId },
    });
    return started;
  });

  app.post<{ Params: { id: string }; Body: { decision: string } }>(
    "/approvals/:id/signal",
    async (req) => {
      await signalJob(req.params.id, "approval", { decision: req.body.decision });
      return { ok: true };
    },
  );

  // 6 conditional-branching
  app.post("/routing/evaluate", async () => startAccepted("conditional-branching"));

  // 7 race-timeout
  app.post("/quotes/race", async () => startAccepted("race-timeout"));

  // 8 queue-drain-loop
  app.post("/jobs/drain", async () => startAccepted("queue-drain-loop"));

  // 9 multi-step-validation
  app.post<{ Body: { subjectId?: string } }>("/kyc/validate", async (req) =>
    startAccepted("multi-step-validation", {
      subjectId: req.body?.subjectId ?? "subject-ok",
    }),
  );

  // 10 crash-recovery
  app.post("/demo/crash-midway", async () => {
    const crashId = `crash-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted("crash-recovery", { crashId });
  });

  // 11 nested-parallel-sequence
  app.post("/reports/build", async () => startAccepted("nested-parallel-sequence"));

  // 12 inventory-reservation
  app.post<{ Body: { sku?: string; qty?: number } }>("/inventory/reserve", async (req) =>
    startAccepted("inventory-reservation", {
      sku: req.body?.sku ?? "sku-apple",
      qty: Number(req.body?.qty ?? 1),
    }),
  );

  // 13 refund-compensation
  app.post<{ Body: { orderId?: string; failShip?: boolean } }>("/refunds", async (req) => {
    const refundId = `ref-${crypto.randomUUID().slice(0, 8)}`;
    return startAccepted("refund-compensation", {
      refundId,
      orderId: req.body?.orderId ?? "order-1004",
      failShip: req.body?.failShip !== false,
    });
  });

  // 14 nightly-report-cron
  app.post("/reports/nightly/start", async () => startAccepted("nightly-report-cron"));

  // 15 webhook-callback
  app.post("/render/start", async () => {
    const started = await startAccepted("webhook-callback");
    await patchJob(started.jobId, {
      status: "waiting_signal",
      result: { waiting: true },
    });
    return started;
  });

  app.post<{ Body: { jobId: string; status: string } }>("/hooks/complete", async (req) => {
    await signalJob(req.body.jobId, "render_complete", { status: req.body.status });
    return { ok: true };
  });

  // 16 app-native-pdf — Node worker generates artifact
  app.post<{ Params: { id: string } }>("/invoices/:id/pdf", async (req) =>
    startAccepted("app-native-pdf", { invoiceId: req.params.id }),
  );

  // 17 http-enrichment — fetch mock-enricher
  app.post<{ Params: { id: string } }>("/enrich/:id", async (req) =>
    startAccepted("http-enrichment", { entityId: req.params.id }),
  );

  // 18 bulk-per-row
  app.post<{ Body: { n?: number } }>("/bulk/process", async (req) => {
    const n = Math.min(Number(req.body?.n ?? 50), 200);
    const batchId = `batch-${crypto.randomUUID().slice(0, 8)}`;
    await sql`
      INSERT INTO bulk_items (batch_id, status)
      SELECT ${batchId}, 'pending' FROM generate_series(1, ${n})
    `;
    return startAccepted("bulk-per-row", { batchId });
  });

  // 19 dual-write-trap — showcase Postgres vs Valkey ordering
  app.post<{ Body: { mode?: string } }>("/demo/dual-write", async (req, reply) => {
    const mode = (req.body?.mode ??
      process.env.CHAOS_DUAL_WRITE_MODE ??
      "pg-first") as "pg-first" | "broker-first" | "fail-after-pg" | "single-plane";
    const id = `dw-${crypto.randomUUID().slice(0, 8)}`;
    const chaos = process.env.CHAOS_DUAL_WRITE_MODE;

    if (mode === "fail-after-pg") {
      await sql`INSERT INTO dual_write_domain (id, note) VALUES (${id}, ${mode})`;
      return reply.code(500).send({
        error: "intentional failure after Postgres write — domain row without Valkey job",
        mode,
        orphanRisk: true,
        jobRecorded: false,
        domainRecorded: true,
        domainId: id,
      });
    }

    if (mode === "broker-first") {
      const jobId = await createJob("dual-write-trap", { mode, domainId: id });
      try {
        await sql`INSERT INTO dual_write_domain (id, note) VALUES (${id}, ${mode})`;
      } catch (e) {
        await patchJob(jobId, {
          status: "failed",
          error: e instanceof Error ? e.message : String(e),
          result: { mode, orphanRisk: true, jobRecorded: true, domainRecorded: false },
        });
        throw e;
      }
      return { jobId, status: "pending" as const };
    }

    // pg-first (default) and single-plane alias
    await sql`INSERT INTO dual_write_domain (id, note) VALUES (${id}, ${mode === "single-plane" ? "pg-first" : mode})`;
    if (chaos === "fail-after-pg") {
      return reply.code(500).send({
        error: "CHAOS_DUAL_WRITE_MODE=fail-after-pg — domain row without Valkey job",
        mode: "fail-after-pg",
        orphanRisk: true,
        jobRecorded: false,
        domainRecorded: true,
        domainId: id,
      });
    }
    const jobId = await createJob("dual-write-trap", {
      mode: mode === "single-plane" ? "pg-first" : mode,
      domainId: id,
    });
    return { jobId, status: "pending" as const };
  });

  // 20 sync-low-latency — sync SQL, no Valkey job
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
