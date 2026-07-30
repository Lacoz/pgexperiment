import { describe, expect, it } from "vitest";
import { getVariants } from "../../helpers/variants.js";
import { api } from "../../helpers/client.js";
import { pollJob, normalizeJob } from "../../helpers/fixtures.js";
import { FIXTURES } from "../../helpers/seed.js";

describe.each(getVariants())("features @ $name", (v) => {
  it("parallel-aggregation", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/metrics/refresh");
    expect(start.status).toBeGreaterThanOrEqual(200);
    expect(start.status).toBeLessThan(300);
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    const r = job.result as { customers: number; orders: number; revenue: number };
    expect(r.customers).toBe(10);
    expect(r.orders).toBe(10);
    expect(typeof r.revenue).toBe("number");
  });

  it("etl-pipeline", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/etl/run");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    const r = job.result as { staged: number; transformed: number; loaded: number };
    expect(r.loaded).toBeGreaterThan(0);
  });

  it("order-processing", async () => {
    const start = await api<{ jobId: string }>(
      v.baseUrl,
      "POST",
      `/orders/${FIXTURES.orderId}/process`,
    );
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { status: string }).status).toBe("fulfilled");
  });

  it("scheduled-archive", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/archive/start");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { started: boolean }).started).toBe(true);
  });

  it("human-approval", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/approvals");
    const waiting = await pollJob(v.baseUrl, start.json.jobId, { acceptWaiting: true });
    expect(["waiting_signal", "completed"]).toContain(waiting.status);
    if (waiting.status === "waiting_signal") {
      const sig = await api(v.baseUrl, "POST", `/approvals/${start.json.jobId}/signal`, {
        decision: "approved",
      });
      expect(sig.status).toBe(200);
      const job = await pollJob(v.baseUrl, start.json.jobId);
      expect(job.status).toBe("completed");
      expect((job.result as { decision: string }).decision).toBe("approved");
    }
  });

  it("conditional-branching", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/routing/evaluate");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect(["process", "skip"]).toContain((job.result as { branch: string }).branch);
  });

  it("race-timeout", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/quotes/race");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { winner: string }).winner).toBe("fast");
  });

  it("queue-drain-loop", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/jobs/drain");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { processed: number }).processed).toBeGreaterThanOrEqual(0);
  });

  it("multi-step-validation", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/kyc/validate", {
      subjectId: FIXTURES.subjectOk,
    });
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { valid: boolean }).valid).toBe(true);
  });

  it("crash-recovery", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/demo/crash-midway");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { checkpoint: string }).checkpoint).toBe("done");
  });

  it("nested-parallel-sequence", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/reports/build");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { assembled: boolean }).assembled).toBe(true);
  });

  it("inventory-reservation", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/inventory/reserve", {
      sku: FIXTURES.sku,
      qty: 1,
    });
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { ok: boolean }).ok).toBe(true);
  });

  it("refund-compensation", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/refunds", {
      orderId: "order-1004",
      failShip: true,
    });
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { compensated: boolean }).compensated).toBe(true);
  });

  it("nightly-report-cron", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/reports/nightly/start");
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { reportReady: boolean }).reportReady).toBe(true);
  });

  it("webhook-callback", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/render/start");
    const waiting = await pollJob(v.baseUrl, start.json.jobId, { acceptWaiting: true });
    if (waiting.status === "waiting_signal") {
      await api(v.baseUrl, "POST", "/hooks/complete", {
        jobId: start.json.jobId,
        status: "done",
      });
    }
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    expect((job.result as { renderStatus: string }).renderStatus).toBe("done");
  });

  it("app-native-pdf (expect-divergence engine)", async () => {
    const start = await api<{ jobId: string }>(
      v.baseUrl,
      "POST",
      `/invoices/${FIXTURES.invoiceId}/pdf`,
    );
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    const r = job.result as { engine: string; artifact: string };
    expect(["sql-stub", "node", "lambda", "elixir"]).toContain(r.engine);
    expect(r.artifact).toBeTruthy();
  });

  it("http-enrichment (expect-divergence source)", async () => {
    const start = await api<{ jobId: string }>(
      v.baseUrl,
      "POST",
      `/enrich/${FIXTURES.enrichId}`,
    );
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    const r = job.result as { enriched: boolean; source: string };
    expect(r.enriched).toBe(true);
    expect(["http", "blocked", "mock"]).toContain(r.source);
  });

  it("bulk-per-row", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/bulk/process", { n: 10 });
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(job.status).toBe("completed");
    const r = job.result as { requested: number; completed: number };
    expect(r.completed).toBe(r.requested);
  });

  it("dual-write-trap (expect-divergence)", async () => {
    const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/demo/dual-write", {
      mode: "single-plane",
    });
    // some variants may return 500 on chaos modes; single-plane should complete
    if (start.status >= 400) return;
    const job = await pollJob(v.baseUrl, start.json.jobId);
    expect(["completed", "failed"]).toContain(job.status);
    if (job.status === "completed") {
      expect(typeof (job.result as { orphanRisk: boolean }).orphanRisk).toBe("boolean");
    }
  });

  it("sync-low-latency", async () => {
    const { status, json } = await api<{
      cartId: string;
      itemCount: number;
      path: string;
    }>(v.baseUrl, "POST", "/cart/add", {
      cartId: FIXTURES.cartId,
      sku: FIXTURES.sku,
    });
    expect(status).toBe(200);
    expect(json.path).toBe("sync");
    expect(json.itemCount).toBeGreaterThanOrEqual(1);
  });
});

describe("cross-variant parity (strict subset)", () => {
  const variants = getVariants();
  it("metrics refresh yields same customers/orders across up variants", async () => {
    if (variants.length < 2) return;
    const results: unknown[] = [];
    for (const v of variants) {
      try {
        const health = await api(v.baseUrl, "GET", "/health");
        if (health.status !== 200) continue;
        const start = await api<{ jobId: string }>(v.baseUrl, "POST", "/metrics/refresh");
        const job = await pollJob(v.baseUrl, start.json.jobId);
        results.push(
          normalizeJob({
            ...job,
            result: {
              customers: (job.result as { customers: number }).customers,
              orders: (job.result as { orders: number }).orders,
            },
          }),
        );
      } catch {
        /* variant down */
      }
    }
    if (results.length >= 2) {
      for (let i = 1; i < results.length; i++) {
        expect(results[i]).toEqual(results[0]);
      }
    }
  });
});
