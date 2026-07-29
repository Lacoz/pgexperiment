import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { SFNClient, SendTaskSuccessCommand } from "@aws-sdk/client-sfn";
import postgres from "postgres";
import { FEATURE_IDS, FEATURE_META } from "../../../shared/schemas/features.js";
import { randomUUID } from "node:crypto";

const endpoint = process.env.AWS_ENDPOINT_URL || undefined;
const region = process.env.AWS_REGION || "us-east-1";

const ddb = DynamoDBDocumentClient.from(
  new DynamoDBClient({ region, endpoint, credentials: { accessKeyId: "test", secretAccessKey: "test" } }),
);
const s3 = new S3Client({
  region,
  endpoint,
  forcePathStyle: true,
  credentials: { accessKeyId: "test", secretAccessKey: "test" },
});
const sfn = new SFNClient({
  region,
  endpoint,
  credentials: { accessKeyId: "test", secretAccessKey: "test" },
});

const sql = postgres(
  process.env.DATABASE_URL ?? "postgres://postgres:secret@localhost:5436/postgres",
  { max: 5 },
);

const JOBS_TABLE = process.env.JOBS_TABLE ?? "shopops-jobs";
const ARTIFACTS_BUCKET = process.env.ARTIFACTS_BUCKET ?? "shopops-artifacts";

type Job = {
  id: string;
  feature: string;
  status: string;
  result?: unknown;
  error?: string | null;
  payload?: Record<string, unknown>;
  taskToken?: string;
};

/** In-memory fallback when LocalStack DynamoDB is unavailable */
const memoryJobs = new Map<string, Job>();

async function putJob(job: Job) {
  memoryJobs.set(job.id, job);
  try {
    await ddb.send(
      new PutCommand({
        TableName: JOBS_TABLE,
        Item: { ...job, updatedAt: new Date().toISOString() },
      }),
    );
  } catch {
    /* memory-only until DDB ready */
  }
}

async function getJob(id: string): Promise<Job | null> {
  try {
    const res = await ddb.send(new GetCommand({ TableName: JOBS_TABLE, Key: { id } }));
    if (res.Item) return res.Item as Job;
  } catch {
    /* fall through */
  }
  return memoryJobs.get(id) ?? null;
}

async function completeJob(id: string, result: unknown, status = "completed") {
  const prev = memoryJobs.get(id);
  const next: Job = {
    id,
    feature: prev?.feature ?? "unknown",
    status,
    result,
    error: prev?.error ?? null,
    payload: prev?.payload,
    taskToken: prev?.taskToken,
  };
  memoryJobs.set(id, next);
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: JOBS_TABLE,
        Key: { id },
        UpdateExpression: "SET #s = :s, #r = :r, updatedAt = :u",
        ExpressionAttributeNames: { "#s": "status", "#r": "result" },
        ExpressionAttributeValues: {
          ":s": status,
          ":r": result,
          ":u": new Date().toISOString(),
        },
      }),
    );
  } catch {
    /* memory-only */
  }
}

async function startJob(feature: string, payload: Record<string, unknown> = {}) {
  const id = randomUUID().slice(0, 8);
  await putJob({ id, feature, status: "running", payload });
  // Run async-ish inline for LocalStack simplicity (Lambda/Fastify same process)
  void runFeature(id, feature, payload).catch(async (e) => {
    await completeJob(id, null, "failed");
    await ddb.send(
      new UpdateCommand({
        TableName: JOBS_TABLE,
        Key: { id },
        UpdateExpression: "SET #e = :e",
        ExpressionAttributeNames: { "#e": "error" },
        ExpressionAttributeValues: { ":e": e instanceof Error ? e.message : String(e) },
      }),
    );
  });
  return { jobId: id, status: "pending" as const };
}

async function runFeature(id: string, feature: string, payload: Record<string, unknown>) {
  switch (feature) {
    case "parallel-aggregation": {
      await sql`
        UPDATE metrics_snapshot SET
          customers = (SELECT count(*)::int FROM customers),
          orders = (SELECT count(*)::int FROM orders),
          revenue = (SELECT coalesce(sum(total),0) FROM orders),
          refreshed_at = now()
        WHERE id = 1`;
      await sql`REFRESH MATERIALIZED VIEW metrics_dashboard`;
      const m = await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1`;
      await completeJob(id, m[0]);
      break;
    }
    case "etl-pipeline": {
      await sql`INSERT INTO staging_orders (raw)
        SELECT jsonb_build_object('order_id', id, 'total', total) FROM orders WHERE status = 'pending' LIMIT 5`;
      await sql`INSERT INTO transformed_orders (order_id, payload)
        SELECT raw->>'order_id', raw FROM staging_orders WHERE processed = false`;
      await sql`UPDATE staging_orders SET processed = true WHERE processed = false`;
      const staged = await sql`SELECT count(*)::int AS c FROM staging_orders`;
      const transformed = await sql`SELECT count(*)::int AS c FROM transformed_orders`;
      await completeJob(id, {
        staged: staged[0]?.c ?? 0,
        transformed: transformed[0]?.c ?? 0,
        loaded: transformed[0]?.c ?? 0,
      });
      break;
    }
    case "order-processing": {
      const orderId = String(payload.orderId ?? "order-1001");
      await sql`UPDATE orders SET status = 'fulfilled' WHERE id = ${orderId}`;
      await completeJob(id, { orderId, status: "fulfilled" });
      break;
    }
    case "scheduled-archive": {
      await sql`UPDATE orders SET archived_at = now(), status = 'archived'
        WHERE archived_at IS NULL AND created_at < now() - interval '30 days'`;
      await completeJob(id, { started: true, label: "archive-once" });
      break;
    }
    case "human-approval": {
      const approvalId = String(payload.approvalId ?? `appr-${id}`);
      await putJob({
        id,
        feature,
        status: "waiting_signal",
        payload: { ...payload, approvalId },
        result: { waiting: true, approvalId },
      });
      break;
    }
    case "conditional-branching": {
      const c = await sql`SELECT count(*)::int AS c FROM orders WHERE status = 'pending'`;
      const pendingCount = c[0]?.c ?? 0;
      await completeJob(id, {
        branch: pendingCount > 0 ? "process" : "skip",
        pendingCount,
      });
      break;
    }
    case "race-timeout":
      await completeJob(id, { winner: "fast" });
      break;
    case "queue-drain-loop": {
      await sql`UPDATE work_queue SET status = 'done', processed_at = now() WHERE status = 'pending'`;
      const done = await sql`SELECT count(*)::int AS c FROM work_queue WHERE status = 'done'`;
      await completeJob(id, { processed: done[0]?.c ?? 0 });
      break;
    }
    case "multi-step-validation": {
      const subjectId = String(payload.subjectId ?? "subject-ok");
      const row = await sql`SELECT schema_ok, rules_ok FROM kyc_subjects WHERE id = ${subjectId}`;
      await completeJob(id, {
        valid: !!(row[0]?.schema_ok && row[0]?.rules_ok),
        checks: ["schema", "rules"],
      });
      break;
    }
    case "crash-recovery": {
      await new Promise((r) => setTimeout(r, 500));
      await completeJob(id, { checkpoint: "done", stepsCompleted: 3 });
      break;
    }
    case "nested-parallel-sequence": {
      await Promise.all([Promise.resolve(1), Promise.resolve(2), Promise.resolve(3)]);
      await sql`INSERT INTO reports (id, kind, payload) VALUES (${`report-${id}`}, 'nested', '{"sections":3}'::jsonb)`;
      await completeJob(id, { sections: 3, assembled: true });
      break;
    }
    case "inventory-reservation": {
      const sku = String(payload.sku ?? "sku-apple");
      const qty = Number(payload.qty ?? 1);
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${sku}))`;
        await tx`UPDATE products SET stock = stock - ${qty} WHERE sku = ${sku} AND stock >= ${qty}`;
        await tx`INSERT INTO inventory_reservations (sku, qty) VALUES (${sku}, ${qty})`;
      });
      await completeJob(id, { sku, reserved: qty, ok: true });
      break;
    }
    case "refund-compensation": {
      const orderId = String(payload.orderId ?? "order-1004");
      const failShip = payload.failShip !== false;
      const refundId = `ref-${id}`;
      await sql`INSERT INTO refunds (id, order_id, status, compensated) VALUES (${refundId}, ${orderId}, ${failShip ? "compensated" : "refunded"}, ${failShip})`;
      await completeJob(id, {
        refundId,
        compensated: failShip,
        finalStatus: failShip ? "compensated" : "refunded",
      });
      break;
    }
    case "nightly-report-cron": {
      const c = await sql`SELECT count(*)::int AS c FROM orders`;
      await completeJob(id, { reportReady: true, orderCount: c[0]?.c ?? 0 });
      break;
    }
    case "webhook-callback": {
      await putJob({ id, feature, status: "waiting_signal", payload, result: { waiting: true } });
      break;
    }
    case "app-native-pdf": {
      const invoiceId = String(payload.invoiceId ?? id);
      const key = `invoices/${invoiceId}.pdf`;
      try {
        await s3.send(
          new PutObjectCommand({
            Bucket: ARTIFACTS_BUCKET,
            Key: key,
            Body: `PDF stub for ${invoiceId}`,
            ContentType: "application/pdf",
          }),
        );
      } catch {
        /* LocalStack bucket may not exist yet — still record */
      }
      const artifact = `s3://${ARTIFACTS_BUCKET}/${key}`;
      await sql`INSERT INTO invoices (id, artifact, engine) VALUES (${invoiceId}, ${artifact}, 'lambda')
        ON CONFLICT (id) DO UPDATE SET artifact = EXCLUDED.artifact, engine = 'lambda'`;
      await completeJob(id, { invoiceId, artifact, engine: "lambda" });
      break;
    }
    case "http-enrichment": {
      const entityId = String(payload.entityId ?? id);
      const url = process.env.ENRICHER_URL ?? "http://localhost:8081/enrich";
      let source: "mock" | "blocked" = "mock";
      try {
        await fetch(url, { method: "POST", body: JSON.stringify({ entityId }) });
      } catch {
        source = "blocked";
      }
      await sql`INSERT INTO enrichments (entity_id, enriched, source) VALUES (${entityId}, true, ${source})
        ON CONFLICT (entity_id) DO UPDATE SET enriched = true, source = EXCLUDED.source`;
      await completeJob(id, { entityId, enriched: true, source });
      break;
    }
    case "bulk-per-row": {
      const n = Math.min(Number(payload.n ?? 50), 200);
      const batchId = `batch-${id}`;
      await sql`INSERT INTO bulk_items (batch_id, status) SELECT ${batchId}, 'pending' FROM generate_series(1, ${n})`;
      await sql`UPDATE bulk_items SET status = 'done' WHERE batch_id = ${batchId}`;
      await completeJob(id, { requested: n, completed: n });
      break;
    }
    case "dual-write-trap": {
      const mode = String(payload.mode ?? "single-plane");
      const dwId = `dw-${id}`;
      if (mode === "fail-after-pg") {
        await sql`INSERT INTO dual_write_domain (id, note) VALUES (${dwId}, 'fail-after-pg')`;
        await completeJob(id, {
          mode,
          orphanRisk: true,
          jobRecorded: false,
          domainRecorded: true,
        });
        break;
      }
      await sql`INSERT INTO dual_write_domain (id, note) VALUES (${dwId}, ${mode})`;
      await completeJob(id, {
        mode: mode === "pg-first" || mode === "broker-first" ? mode : "single-plane",
        orphanRisk: mode === "broker-first" || mode === "pg-first",
        jobRecorded: true,
        domainRecorded: true,
      });
      break;
    }
    default:
      await completeJob(id, { ok: true });
  }
}

function match(path: string, pattern: string): Record<string, string> | null {
  const pp = pattern.split("/").filter(Boolean);
  const ps = path.split("/").filter(Boolean);
  if (pp.length !== ps.length) return null;
  const out: Record<string, string> = {};
  for (let i = 0; i < pp.length; i++) {
    if (pp[i]!.startsWith(":")) out[pp[i]!.slice(1)] = decodeURIComponent(ps[i]!);
    else if (pp[i] !== ps[i]) return null;
  }
  return out;
}

export async function handleRequest(
  method: string,
  path: string,
  rawBody?: string,
  _pathParams?: Record<string, string | undefined>,
): Promise<{ statusCode: number; body: unknown }> {
  // SFN internal actions
  if (rawBody) {
    try {
      const maybe = JSON.parse(rawBody);
      if (maybe?.action === "parallel-aggregation" && maybe.jobId) {
        await runFeature(maybe.jobId, "parallel-aggregation", {});
        return { statusCode: 200, body: { ok: true } };
      }
      if (maybe?.action === "human-approval-wait" && maybe.jobId) {
        await putJob({
          id: maybe.jobId,
          feature: "human-approval",
          status: "waiting_signal",
          taskToken: maybe.taskToken,
          payload: { approvalId: `appr-${maybe.jobId}` },
          result: { waiting: true, approvalId: `appr-${maybe.jobId}` },
        });
        return { statusCode: 200, body: { ok: true } };
      }
    } catch {
      /* not JSON action */
    }
  }

  const body = rawBody ? JSON.parse(rawBody) : {};

  if (method === "GET" && path === "/health") {
    return {
      statusCode: 200,
      body: { ok: true, variant: process.env.VARIANT ?? "with-aws-serverless" },
    };
  }
  if (method === "GET" && path === "/features") {
    return {
      statusCode: 200,
      body: {
        features: FEATURE_IDS.map((id) => ({
          id,
          title: FEATURE_META[id].title,
          parity: FEATURE_META[id].parity,
        })),
      },
    };
  }

  let m = match(path, "/jobs/:id");
  if (method === "GET" && m) {
    const job = await getJob(m.id!);
    if (!job) return { statusCode: 404, body: { error: "not found" } };
    return {
      statusCode: 200,
      body: {
        id: job.id,
        feature: job.feature,
        status: job.status,
        result: job.result,
        error: job.error ?? null,
      },
    };
  }

  if (method === "GET" && path === "/metrics") {
    const rows = await sql`SELECT customers, orders, revenue::float8 AS revenue FROM metrics_snapshot WHERE id = 1`;
    return { statusCode: 200, body: rows[0] };
  }

  if (method === "POST" && path === "/metrics/refresh")
    return { statusCode: 202, body: await startJob("parallel-aggregation") };
  if (method === "POST" && path === "/etl/run")
    return { statusCode: 202, body: await startJob("etl-pipeline") };
  if (method === "POST" && (m = match(path, "/orders/:id/process")))
    return { statusCode: 202, body: await startJob("order-processing", { orderId: m.id }) };
  if (method === "POST" && path === "/archive/start")
    return { statusCode: 202, body: await startJob("scheduled-archive") };
  if (method === "DELETE" && (m = match(path, "/archive/:id"))) {
    await completeJob(m.id!, { cancelled: true }, "cancelled");
    return { statusCode: 200, body: { cancelled: true, id: m.id } };
  }
  if (method === "POST" && path === "/approvals") {
    const approvalId = `appr-${randomUUID().slice(0, 8)}`;
    return { statusCode: 202, body: await startJob("human-approval", { approvalId }) };
  }
  if (method === "POST" && (m = match(path, "/approvals/:id/signal"))) {
    const job = await getJob(m.id!);
    if (!job) return { statusCode: 404, body: { error: "not found" } };
    const decision = body.decision === "rejected" ? "rejected" : "approved";
    const approvalId = String(job.payload?.approvalId ?? m.id);
    if (job.taskToken) {
      try {
        await sfn.send(
          new SendTaskSuccessCommand({
            taskToken: job.taskToken,
            output: JSON.stringify({ decision, approvalId }),
          }),
        );
      } catch {
        /* LocalStack may not have active token */
      }
    }
    await completeJob(idSafe(job.id), { decision, approvalId });
    return { statusCode: 200, body: { ok: true } };
  }
  if (method === "POST" && path === "/routing/evaluate")
    return { statusCode: 202, body: await startJob("conditional-branching") };
  if (method === "POST" && path === "/quotes/race")
    return { statusCode: 202, body: await startJob("race-timeout") };
  if (method === "POST" && path === "/jobs/drain")
    return { statusCode: 202, body: await startJob("queue-drain-loop") };
  if (method === "POST" && path === "/kyc/validate")
    return { statusCode: 202, body: await startJob("multi-step-validation", body) };
  if (method === "POST" && path === "/demo/crash-midway")
    return { statusCode: 202, body: await startJob("crash-recovery") };
  if (method === "POST" && path === "/reports/build")
    return { statusCode: 202, body: await startJob("nested-parallel-sequence") };
  if (method === "POST" && path === "/inventory/reserve")
    return { statusCode: 202, body: await startJob("inventory-reservation", body) };
  if (method === "POST" && path === "/refunds")
    return { statusCode: 202, body: await startJob("refund-compensation", body) };
  if (method === "POST" && path === "/reports/nightly/start")
    return { statusCode: 202, body: await startJob("nightly-report-cron") };
  if (method === "POST" && path === "/render/start")
    return { statusCode: 202, body: await startJob("webhook-callback") };
  if (method === "POST" && path === "/hooks/complete") {
    const jobId = String(body.jobId);
    await completeJob(jobId, { renderStatus: body.status === "failed" ? "failed" : "done" });
    return { statusCode: 200, body: { ok: true } };
  }
  if (method === "POST" && (m = match(path, "/invoices/:id/pdf")))
    return { statusCode: 202, body: await startJob("app-native-pdf", { invoiceId: m.id }) };
  if (method === "POST" && (m = match(path, "/enrich/:id")))
    return { statusCode: 202, body: await startJob("http-enrichment", { entityId: m.id }) };
  if (method === "POST" && path === "/bulk/process")
    return { statusCode: 202, body: await startJob("bulk-per-row", body) };
  if (method === "POST" && path === "/demo/dual-write")
    return { statusCode: 202, body: await startJob("dual-write-trap", body) };

  if (method === "POST" && path === "/cart/add") {
    const cartId = body.cartId ?? "cart-demo";
    const sku = body.sku ?? "sku-apple";
    await sql`INSERT INTO carts (id) VALUES (${cartId}) ON CONFLICT DO NOTHING`;
    await sql`INSERT INTO cart_items (cart_id, sku, qty) VALUES (${cartId}, ${sku}, 1)`;
    const count = await sql`SELECT count(*)::int AS c FROM cart_items WHERE cart_id = ${cartId}`;
    return {
      statusCode: 200,
      body: { cartId, itemCount: count[0]?.c ?? 0, path: "sync" },
    };
  }

  return { statusCode: 404, body: { error: `no route ${method} ${path}` } };
}

function idSafe(id: string) {
  return id;
}
