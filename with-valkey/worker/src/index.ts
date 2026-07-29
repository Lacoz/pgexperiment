import type { FeatureId } from "@shopops/shared/schemas/features.js";
import Redis from "ioredis";
import postgres from "postgres";

const STREAM = "jobs:stream";
const GROUP = "shopops";
const CONSUMER = `worker-${process.pid}`;

const redis = new Redis(process.env.VALKEY_URL ?? "redis://localhost:6379", {
  maxRetriesPerRequest: null,
});

const sql = postgres(process.env.DATABASE_URL ?? "postgres://postgres:secret@localhost:5435/postgres", {
  max: 10,
});

function jobKey(id: string) {
  return `job:${id}`;
}

function signalKey(id: string) {
  return `signal:${id}`;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function patchJob(
  id: string,
  patch: Partial<{ status: string; result: unknown; error: string | null }>,
) {
  const fields: Record<string, string> = {};
  if (patch.status) fields.status = patch.status;
  if (patch.error !== undefined) fields.error = patch.error ?? "";
  if (patch.result !== undefined) fields.result = JSON.stringify(patch.result);
  if (Object.keys(fields).length) await redis.hset(jobKey(id), fields);
}

async function isCancelled(id: string): Promise<boolean> {
  const s = await redis.hget(jobKey(id), "status");
  return s === "cancelled";
}

async function waitForSignal(
  jobId: string,
  name: string,
  timeoutSec = 3600,
): Promise<unknown> {
  await patchJob(jobId, { status: "waiting_signal" });
  const deadline = Date.now() + timeoutSec * 1000;
  while (Date.now() < deadline) {
    if (await isCancelled(jobId)) throw new Error("cancelled");
    const res = await redis.blpop(signalKey(jobId), 5);
    if (!res) continue;
    const [, raw] = res;
    const msg = JSON.parse(raw) as { name: string; payload: unknown };
    if (msg.name === name) return msg.payload;
    await redis.rpush(signalKey(jobId), raw);
    await sleep(100);
  }
  throw new Error(`signal ${name} timed out`);
}

type Ctx = { jobId: string; payload: Record<string, unknown> };

async function handleParallelAggregation(): Promise<unknown> {
  const [customers, orders, revenue] = await Promise.all([
    sql`SELECT count(*)::int AS c FROM customers`,
    sql`SELECT count(*)::int AS c FROM orders`,
    sql`SELECT coalesce(sum(total),0)::float8 AS c FROM orders`,
  ]);
  await sql`
    UPDATE metrics_snapshot SET
      customers = ${customers[0]!.c},
      orders = ${orders[0]!.c},
      revenue = ${revenue[0]!.c},
      refreshed_at = now()
    WHERE id = 1
  `;
  await sql`REFRESH MATERIALIZED VIEW metrics_dashboard`;
  const m = await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1`;
  return m[0];
}

async function handleEtlPipeline(): Promise<unknown> {
  await sql`
    INSERT INTO staging_orders (raw)
    SELECT jsonb_build_object('order_id', id, 'total', total) FROM orders WHERE status = 'pending' LIMIT 5
  `;
  const staged = await sql`SELECT count(*)::int AS c FROM staging_orders WHERE processed = false`;
  await sql`
    INSERT INTO transformed_orders (order_id, payload)
    SELECT raw->>'order_id', raw FROM staging_orders WHERE processed = false
  `;
  await sql`UPDATE staging_orders SET processed = true WHERE processed = false`;
  const transformed = await sql`SELECT count(*)::int AS c FROM transformed_orders`;
  return {
    staged: staged[0]?.c ?? 0,
    transformed: transformed[0]?.c ?? 0,
    loaded: transformed[0]?.c ?? 0,
  };
}

async function handleOrderProcessing(ctx: Ctx): Promise<unknown> {
  const orderId = String(ctx.payload.orderId ?? "order-1001");
  await sql`UPDATE orders SET status = 'validated' WHERE id = ${orderId}`;
  await sql`UPDATE orders SET status = 'fulfilled' WHERE id = ${orderId}`;
  return { orderId, status: "fulfilled" as const };
}

async function handleScheduledArchive(ctx: Ctx): Promise<unknown> {
  await sql`
    UPDATE orders SET archived_at = now(), status = 'archived'
    WHERE archived_at IS NULL AND created_at < now() - interval '30 days'
  `;
  return { started: true as const, label: String(ctx.payload.label ?? "archive-once") };
}

async function handleHumanApproval(ctx: Ctx): Promise<unknown> {
  const approvalId = String(ctx.payload.approvalId ?? `appr-${crypto.randomUUID().slice(0, 8)}`);
  await patchJob(ctx.jobId, { result: { waiting: true, approvalId } });
  const sig = (await waitForSignal(ctx.jobId, "approval")) as { decision?: string };
  const decision = sig.decision === "approved" ? "approved" : "rejected";
  return { decision, approvalId };
}

async function handleConditionalBranching(): Promise<unknown> {
  const pending = await sql`SELECT count(*)::int AS c FROM orders WHERE status = 'pending'`;
  const n = pending[0]?.c ?? 0;
  if (n > 0) return { branch: "process" as const, pendingCount: n };
  return { branch: "skip" as const, pendingCount: 0 };
}

async function handleRaceTimeout(): Promise<unknown> {
  const fast = Promise.resolve({ winner: "fast" as const });
  const slow = sleep(30_000).then(() => ({ winner: "timeout" as const }));
  return Promise.race([fast, slow]);
}

async function handleQueueDrainLoop(): Promise<unknown> {
  for (;;) {
    if (await sql`SELECT count(*)::int AS c FROM work_queue WHERE status = 'pending'`.then(
      (r) => (r[0]?.c ?? 0) === 0,
    )) {
      break;
    }
    await sql`
      UPDATE work_queue SET status = 'done', processed_at = now()
      WHERE id = (SELECT id FROM work_queue WHERE status = 'pending' ORDER BY id LIMIT 1)
    `;
  }
  const done = await sql`SELECT count(*)::int AS c FROM work_queue WHERE status = 'done'`;
  return { processed: done[0]?.c ?? 0 };
}

async function handleMultiStepValidation(ctx: Ctx): Promise<unknown> {
  const subjectId = String(ctx.payload.subjectId ?? "subject-ok");
  const rows = await sql`SELECT schema_ok, rules_ok FROM kyc_subjects WHERE id = ${subjectId}`;
  const row = rows[0];
  const valid = Boolean(row?.schema_ok && row?.rules_ok);
  return { valid, checks: ["schema", "rules"] };
}

async function handleCrashRecovery(ctx: Ctx): Promise<unknown> {
  const crashId = String(ctx.payload.crashId ?? `crash-${crypto.randomUUID().slice(0, 8)}`);
  await sql`
    INSERT INTO crash_demo (id, step, done) VALUES (${crashId}, 1, false)
    ON CONFLICT (id) DO UPDATE SET step = 1, done = false
  `;
  await sleep(2000);
  await sql`UPDATE crash_demo SET step = 2 WHERE id = ${crashId}`;
  await sleep(1000);
  await sql`UPDATE crash_demo SET step = 3, done = true WHERE id = ${crashId}`;
  return { checkpoint: "done" as const, stepsCompleted: 3 };
}

async function handleNestedParallelSequence(): Promise<unknown> {
  await Promise.all([
    sql`SELECT 1 AS section`,
    sql`SELECT 2 AS section`,
    sql`SELECT 3 AS section`,
  ]);
  await sql`
    INSERT INTO reports (id, kind, payload)
    VALUES ('report-' || substr(md5(random()::text),1,8), 'nested', '{"sections":3}'::jsonb)
  `;
  return { sections: 3, assembled: true as const };
}

async function handleInventoryReservation(ctx: Ctx): Promise<unknown> {
  const sku = String(ctx.payload.sku ?? "sku-apple");
  const qty = Number(ctx.payload.qty ?? 1);
  await sql.begin(async (tx) => {
    await tx.unsafe(`SELECT pg_advisory_xact_lock(hashtext('${sku.replace(/'/g, "''")}'))`);
    const updated = await tx`
      UPDATE products SET stock = stock - ${qty} WHERE sku = ${sku} AND stock >= ${qty}
      RETURNING sku
    `;
    if (!updated.length) throw new Error("insufficient stock");
    await tx`INSERT INTO inventory_reservations (sku, qty) VALUES (${sku}, ${qty})`;
  });
  return { sku, reserved: qty, ok: true };
}

async function handleRefundCompensation(ctx: Ctx): Promise<unknown> {
  const refundId = String(ctx.payload.refundId ?? `ref-${crypto.randomUUID().slice(0, 8)}`);
  const orderId = String(ctx.payload.orderId ?? "order-1004");
  const failShip = ctx.payload.failShip !== false;
  await sql`INSERT INTO refunds (id, order_id, status) VALUES (${refundId}, ${orderId}, 'charged')`;
  if (failShip) {
    await sql`UPDATE refunds SET status = 'compensated', compensated = true WHERE id = ${refundId}`;
    return { refundId, compensated: true, finalStatus: "compensated" as const };
  }
  await sql`UPDATE refunds SET status = 'refunded' WHERE id = ${refundId}`;
  return { refundId, compensated: false, finalStatus: "refunded" as const };
}

async function handleNightlyReportCron(): Promise<unknown> {
  await sql`
    INSERT INTO reports (id, kind, payload)
    SELECT 'nightly-' || substr(md5(random()::text),1,8), 'nightly',
           jsonb_build_object('orderCount', count(*)) FROM orders
  `;
  const count = await sql`SELECT count(*)::int AS c FROM orders`;
  return { reportReady: true as const, orderCount: count[0]?.c ?? 0 };
}

async function handleWebhookCallback(ctx: Ctx): Promise<unknown> {
  await patchJob(ctx.jobId, { result: { waiting: true } });
  const sig = (await waitForSignal(ctx.jobId, "render_complete")) as { status?: string };
  const renderStatus = sig.status === "failed" ? "failed" : "done";
  return { renderStatus };
}

async function handleAppNativePdf(ctx: Ctx): Promise<unknown> {
  const invoiceId = String(ctx.payload.invoiceId ?? "inv-demo");
  const artifact = `node://invoice/${invoiceId}.pdf`;
  await sql`
    INSERT INTO invoices (id, artifact, engine)
    VALUES (${invoiceId}, ${artifact}, 'node')
    ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'node'
  `;
  return { invoiceId, artifact, engine: "node" as const };
}

async function handleHttpEnrichment(ctx: Ctx): Promise<unknown> {
  const entityId = String(ctx.payload.entityId ?? "entity-1");
  const enricher = process.env.ENRICHER_URL ?? "http://localhost:8080/enrich";
  let payload: unknown = { note: "enricher unavailable" };
  try {
    const resp = await fetch(enricher, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entityId }),
    });
    payload = await resp.json();
  } catch {
    /* mock fallback */
  }
  await sql`
    INSERT INTO enrichments (entity_id, enriched, source, payload)
    VALUES (${entityId}, true, 'mock', ${sql.json(payload as never)})
    ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = 'mock', payload = EXCLUDED.payload
  `;
  return { entityId, enriched: true, source: "mock" as const };
}

async function handleBulkPerRow(ctx: Ctx): Promise<unknown> {
  const batchId = String(ctx.payload.batchId);
  for (;;) {
    const pending = await sql`
      SELECT count(*)::int AS c FROM bulk_items WHERE batch_id = ${batchId} AND status = 'pending'
    `;
    if ((pending[0]?.c ?? 0) === 0) break;
    await sql`
      UPDATE bulk_items SET status = 'done'
      WHERE id = (
        SELECT id FROM bulk_items WHERE batch_id = ${batchId} AND status = 'pending' ORDER BY id LIMIT 1
      )
    `;
  }
  const total = await sql`SELECT count(*)::int AS c FROM bulk_items WHERE batch_id = ${batchId}`;
  const done = await sql`
    SELECT count(*)::int AS c FROM bulk_items WHERE batch_id = ${batchId} AND status = 'done'
  `;
  return { requested: total[0]?.c ?? 0, completed: done[0]?.c ?? 0 };
}

async function handleDualWriteTrap(ctx: Ctx): Promise<unknown> {
  const mode = String(ctx.payload.mode ?? "pg-first");
  const domainId = String(ctx.payload.domainId ?? "");
  const domain =
    domainId.length > 0
      ? await sql`SELECT id FROM dual_write_domain WHERE id = ${domainId}`
      : [];
  return {
    mode,
    orphanRisk: false,
    jobRecorded: true,
    domainRecorded: domain.length > 0,
  };
}

async function processFeature(feature: FeatureId, ctx: Ctx): Promise<unknown> {
  switch (feature) {
    case "parallel-aggregation":
      return handleParallelAggregation();
    case "etl-pipeline":
      return handleEtlPipeline();
    case "order-processing":
      return handleOrderProcessing(ctx);
    case "scheduled-archive":
      return handleScheduledArchive(ctx);
    case "human-approval":
      return handleHumanApproval(ctx);
    case "conditional-branching":
      return handleConditionalBranching();
    case "race-timeout":
      return handleRaceTimeout();
    case "queue-drain-loop":
      return handleQueueDrainLoop();
    case "multi-step-validation":
      return handleMultiStepValidation(ctx);
    case "crash-recovery":
      return handleCrashRecovery(ctx);
    case "nested-parallel-sequence":
      return handleNestedParallelSequence();
    case "inventory-reservation":
      return handleInventoryReservation(ctx);
    case "refund-compensation":
      return handleRefundCompensation(ctx);
    case "nightly-report-cron":
      return handleNightlyReportCron();
    case "webhook-callback":
      return handleWebhookCallback(ctx);
    case "app-native-pdf":
      return handleAppNativePdf(ctx);
    case "http-enrichment":
      return handleHttpEnrichment(ctx);
    case "bulk-per-row":
      return handleBulkPerRow(ctx);
    case "dual-write-trap":
      return handleDualWriteTrap(ctx);
    default:
      throw new Error(`unsupported feature: ${feature}`);
  }
}

async function ensureGroup() {
  try {
    await redis.xgroup("CREATE", STREAM, GROUP, "0", "MKSTREAM");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes("BUSYGROUP")) throw e;
  }
}

async function processMessage(jobId: string, feature: FeatureId, payloadRaw: string) {
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(payloadRaw || "{}") as Record<string, unknown>;
  } catch {
    payload = {};
  }

  if (await isCancelled(jobId)) {
    await patchJob(jobId, { status: "cancelled" });
    return;
  }

  await patchJob(jobId, { status: "running" });

  try {
    const result = await processFeature(feature, { jobId, payload });
    if (!(await isCancelled(jobId))) {
      await patchJob(jobId, { status: "completed", result, error: null });
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    if (error === "cancelled") {
      await patchJob(jobId, { status: "cancelled" });
    } else {
      await patchJob(jobId, { status: "failed", error });
    }
  }
}

async function loop() {
  console.log(`worker ${CONSUMER} listening on ${STREAM}/${GROUP}`);
  for (;;) {
    const rows = await redis.xreadgroup(
      "GROUP",
      GROUP,
      CONSUMER,
      "COUNT",
      1,
      "BLOCK",
      5000,
      "STREAMS",
      STREAM,
      ">",
    );
    if (!rows) continue;
    for (const [, messages] of rows) {
      for (const [id, fields] of messages) {
        const map: Record<string, string> = {};
        for (let i = 0; i < fields.length; i += 2) {
          map[fields[i]!] = fields[i + 1]!;
        }
        const jobId = map.jobId;
        const feature = map.feature as FeatureId;
        if (!jobId || !feature) {
          await redis.xack(STREAM, GROUP, id);
          continue;
        }
        await processMessage(jobId, feature, map.payload ?? "{}");
        await redis.xack(STREAM, GROUP, id);
      }
    }
  }
}

async function main() {
  while (true) {
    try {
      await redis.ping();
      break;
    } catch {
      await sleep(500);
    }
  }
  await ensureGroup();
  await loop();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
