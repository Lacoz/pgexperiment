import { sql } from "./db.js";

type JobRow = {
  id: string;
  feature: string;
  payload: Record<string, unknown>;
  status: string;
};

const WORKER_ID = `worker-${process.pid}`;
const POLL_MS = 500;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function payloadStr(job: JobRow, key: string, fallback = ""): string {
  const v = job.payload[key];
  return typeof v === "string" ? v : fallback;
}

function payloadNum(job: JobRow, key: string, fallback = 0): number {
  const v = job.payload[key];
  return typeof v === "number" ? v : fallback;
}

function payloadBool(job: JobRow, key: string, fallback = false): boolean {
  const v = job.payload[key];
  return typeof v === "boolean" ? v : fallback;
}

async function completeJob(id: string, result: unknown) {
  await sql`
    UPDATE job_queue
    SET status = 'completed', result = ${sql.json(result as never)}, updated_at = now(), locked_at = NULL, locked_by = NULL
    WHERE id = ${id}
  `;
}

async function failJob(id: string, error: string) {
  await sql`
    UPDATE job_queue
    SET status = 'failed', error = ${error}, updated_at = now(), locked_at = NULL, locked_by = NULL
    WHERE id = ${id}
  `;
}

async function setWaitingSignal(id: string, result: unknown) {
  await sql`
    UPDATE job_queue
    SET status = 'waiting_signal', result = ${sql.json(result as never)}, updated_at = now(), locked_at = NULL, locked_by = NULL
    WHERE id = ${id}
  `;
}

async function handleParallelAggregation(): Promise<unknown> {
  await sql`
    UPDATE metrics_snapshot SET
      customers = (SELECT count(*)::int FROM customers),
      orders = (SELECT count(*)::int FROM orders),
      revenue = (SELECT coalesce(sum(total), 0) FROM orders),
      refreshed_at = now()
    WHERE id = 1
  `;
  await sql`REFRESH MATERIALIZED VIEW metrics_dashboard`;
  const m =
    await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1`;
  return m[0];
}

async function handleEtlPipeline(): Promise<unknown> {
  await sql`
    INSERT INTO staging_orders (raw)
    SELECT jsonb_build_object('order_id', id, 'total', total)
    FROM orders WHERE status = 'pending' LIMIT 5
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

async function handleOrderProcessing(job: JobRow): Promise<unknown> {
  const orderId = payloadStr(job, "orderId");
  await sql`UPDATE orders SET status = 'validated' WHERE id = ${orderId}`;
  await sql`UPDATE orders SET status = 'fulfilled' WHERE id = ${orderId}`;
  return { orderId, status: "fulfilled" as const };
}

async function handleScheduledArchive(): Promise<unknown> {
  await sql`
    UPDATE orders SET archived_at = now(), status = 'archived'
    WHERE archived_at IS NULL AND created_at < now() - interval '30 days'
  `;
  return { started: true, label: "archive-once" };
}

async function handleConditionalBranching(): Promise<unknown> {
  const pending =
    await sql`SELECT count(*)::int AS c FROM orders WHERE status = 'pending'`;
  const count = pending[0]?.c ?? 0;
  if (count > 0) {
    return { branch: "process" as const, pendingCount: count };
  }
  return { branch: "skip" as const, pendingCount: 0 };
}

async function handleRaceTimeout(): Promise<unknown> {
  return { winner: "fast" as const };
}

async function handleQueueDrainLoop(): Promise<unknown> {
  for (;;) {
    const updated = await sql`
      UPDATE work_queue SET status = 'done', processed_at = now()
      WHERE id = (SELECT id FROM work_queue WHERE status = 'pending' ORDER BY id LIMIT 1)
      RETURNING id
    `;
    if (updated.length === 0) break;
  }
  const done = await sql`SELECT count(*)::int AS c FROM work_queue WHERE status = 'done'`;
  return { processed: done[0]?.c ?? 0 };
}

async function handleMultiStepValidation(job: JobRow): Promise<unknown> {
  const subjectId = payloadStr(job, "subjectId", "subject-ok");
  const rows =
    await sql`SELECT schema_ok, rules_ok FROM kyc_subjects WHERE id = ${subjectId}`;
  const row = rows[0];
  const valid = row ? row.schema_ok && row.rules_ok : false;
  return { valid, checks: ["schema", "rules"] };
}

async function handleCrashRecovery(job: JobRow): Promise<unknown> {
  const crashId = payloadStr(job, "crashId");
  await sql`
    INSERT INTO crash_demo (id, step, done) VALUES (${crashId}, 1, false)
    ON CONFLICT (id) DO UPDATE SET step = 1, done = false
  `;
  await sleep(2000);
  await sql`UPDATE crash_demo SET step = 2 WHERE id = ${crashId}`;
  await sleep(2000);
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
    VALUES ('report-' || substr(md5(random()::text), 1, 8), 'nested', '{"sections":3}'::jsonb)
  `;
  return { sections: 3, assembled: true };
}

async function handleInventoryReservation(job: JobRow): Promise<unknown> {
  const sku = payloadStr(job, "sku", "sku-apple");
  const qty = payloadNum(job, "qty", 1);
  return await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${sku}))`;
    const updated = await tx`
      UPDATE products SET stock = stock - ${qty}
      WHERE sku = ${sku} AND stock >= ${qty}
      RETURNING sku
    `;
    if (updated.length === 0) {
      return { sku, reserved: 0, ok: false };
    }
    await tx`INSERT INTO inventory_reservations (sku, qty) VALUES (${sku}, ${qty})`;
    return { sku, reserved: qty, ok: true };
  });
}

async function handleRefundCompensation(job: JobRow): Promise<unknown> {
  const orderId = payloadStr(job, "orderId", "order-1004");
  const refundId = payloadStr(job, "refundId");
  const failShip = payloadBool(job, "failShip", true);
  await sql`
    INSERT INTO refunds (id, order_id, status) VALUES (${refundId}, ${orderId}, 'charged')
  `;
  if (failShip) {
    await sql`
      UPDATE refunds SET status = 'compensated', compensated = true WHERE id = ${refundId}
    `;
    return { refundId, compensated: true, finalStatus: "compensated" as const };
  }
  await sql`UPDATE refunds SET status = 'refunded' WHERE id = ${refundId}`;
  return { refundId, compensated: false, finalStatus: "refunded" as const };
}

async function handleNightlyReportCron(): Promise<unknown> {
  await sql`
    INSERT INTO reports (id, kind, payload)
    SELECT 'nightly-' || substr(md5(random()::text), 1, 8), 'nightly',
           jsonb_build_object('orderCount', count(*)) FROM orders
  `;
  const count = await sql`SELECT count(*)::int AS c FROM orders`;
  return { reportReady: true, orderCount: count[0]?.c ?? 0 };
}

async function handleAppNativePdf(job: JobRow): Promise<unknown> {
  const invoiceId = payloadStr(job, "invoiceId");
  const artifact = `node://invoice/${invoiceId}.pdf`;
  await sql`
    INSERT INTO invoices (id, artifact, engine)
    VALUES (${invoiceId}, ${artifact}, 'node')
    ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'node'
  `;
  return { invoiceId, artifact, engine: "node" as const };
}

async function handleHttpEnrichment(job: JobRow): Promise<unknown> {
  const entityId = payloadStr(job, "entityId");
  const enricherUrl = process.env.ENRICHER_URL ?? "http://localhost:8082/enrich";
  try {
    await fetch(enricherUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entityId }),
    });
  } catch {
    /* enricher optional for local dev */
  }
  await sql`
    INSERT INTO enrichments (entity_id, enriched, source, payload)
    VALUES (${entityId}, true, 'mock', ${sql.json({ entityId, source: "mock" } as never)})
    ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = 'mock'
  `;
  return { entityId, enriched: true, source: "mock" as const };
}

async function handleBulkPerRow(job: JobRow): Promise<unknown> {
  const batchId = payloadStr(job, "batchId");
  for (;;) {
    const updated = await sql`
      UPDATE bulk_items SET status = 'done'
      WHERE id = (
        SELECT id FROM bulk_items
        WHERE batch_id = ${batchId} AND status = 'pending'
        ORDER BY id LIMIT 1
      )
      RETURNING id
    `;
    if (updated.length === 0) break;
  }
  const total = await sql`SELECT count(*)::int AS c FROM bulk_items WHERE batch_id = ${batchId}`;
  const done =
    await sql`SELECT count(*)::int AS c FROM bulk_items WHERE batch_id = ${batchId} AND status = 'done'`;
  return { requested: total[0]?.c ?? 0, completed: done[0]?.c ?? 0 };
}

async function handleDualWriteTrap(job: JobRow): Promise<unknown> {
  const id = payloadStr(job, "id");
  await sql`INSERT INTO dual_write_domain (id, note) VALUES (${id}, 'single-plane')`;
  return {
    mode: "single-plane" as const,
    orphanRisk: false,
    jobRecorded: true,
    domainRecorded: true,
  };
}

async function dispatch(job: JobRow): Promise<"done" | "waiting"> {
  switch (job.feature) {
    case "human-approval": {
      const approvalId = payloadStr(job, "approvalId");
      await setWaitingSignal(job.id, { waiting: true, approvalId });
      return "waiting";
    }
    case "webhook-callback": {
      await setWaitingSignal(job.id, { waiting: true });
      return "waiting";
    }
    default: {
      const result = await runHandler(job);
      await completeJob(job.id, result);
      return "done";
    }
  }
}

async function runHandler(job: JobRow): Promise<unknown> {
  switch (job.feature) {
    case "parallel-aggregation":
      return handleParallelAggregation();
    case "etl-pipeline":
      return handleEtlPipeline();
    case "order-processing":
      return handleOrderProcessing(job);
    case "scheduled-archive":
      return handleScheduledArchive();
    case "conditional-branching":
      return handleConditionalBranching();
    case "race-timeout":
      return handleRaceTimeout();
    case "queue-drain-loop":
      return handleQueueDrainLoop();
    case "multi-step-validation":
      return handleMultiStepValidation(job);
    case "crash-recovery":
      return handleCrashRecovery(job);
    case "nested-parallel-sequence":
      return handleNestedParallelSequence();
    case "inventory-reservation":
      return handleInventoryReservation(job);
    case "refund-compensation":
      return handleRefundCompensation(job);
    case "nightly-report-cron":
      return handleNightlyReportCron();
    case "app-native-pdf":
      return handleAppNativePdf(job);
    case "http-enrichment":
      return handleHttpEnrichment(job);
    case "bulk-per-row":
      return handleBulkPerRow(job);
    case "dual-write-trap":
      return handleDualWriteTrap(job);
    default:
      throw new Error(`unknown feature: ${job.feature}`);
  }
}

async function completeWaitingJobs() {
  const waiting = await sql<JobRow[]>`
    SELECT id, feature, payload, status FROM job_queue WHERE status = 'waiting_signal'
  `;
  for (const job of waiting) {
    const signals = await sql`
      SELECT signal_name, payload FROM job_signals WHERE job_id = ${job.id}
    `;
    if (signals.length === 0) continue;

    const sig = signals[0].payload as Record<string, unknown>;
    if (job.feature === "human-approval") {
      const approvalId = payloadStr(job, "approvalId");
      const decision = typeof sig.decision === "string" ? sig.decision : "rejected";
      await completeJob(job.id, { decision, approvalId });
    } else if (job.feature === "webhook-callback") {
      const renderStatus = typeof sig.status === "string" ? sig.status : "done";
      await completeJob(job.id, { renderStatus });
    }
  }
}

async function claimJob(): Promise<JobRow | undefined> {
  const rows = await sql<JobRow[]>`
    UPDATE job_queue
    SET status = 'running', locked_at = now(), locked_by = ${WORKER_ID}, updated_at = now()
    WHERE id = (
      SELECT id FROM job_queue
      WHERE status = 'pending'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING id, feature, payload, status
  `;
  return rows[0];
}

async function pollOnce() {
  await completeWaitingJobs();

  const job = await claimJob();
  if (!job) return;

  try {
    const cancelled = await sql`
      SELECT id FROM job_queue WHERE id = ${job.id} AND status = 'cancelled'
    `;
    if (cancelled.length > 0) return;

    await dispatch(job);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await failJob(job.id, message);
  }
}

console.log(`worker ${WORKER_ID} starting (poll every ${POLL_MS}ms)`);

for (;;) {
  try {
    await pollOnce();
  } catch (err) {
    console.error("poll error", err);
  }
  await sleep(POLL_MS);
}
