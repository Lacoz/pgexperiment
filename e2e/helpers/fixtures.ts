import { api } from "./client.js";

export type JobView = {
  id: string;
  feature: string;
  status: string;
  result?: unknown;
  error?: string | null;
};

const TERMINAL = new Set(["completed", "failed", "cancelled", "waiting_signal"]);

export async function pollJob(
  baseUrl: string,
  jobId: string,
  opts?: { timeoutMs?: number; acceptWaiting?: boolean },
): Promise<JobView> {
  const timeoutMs = opts?.timeoutMs ?? 90_000;
  const start = Date.now();
  let last: JobView | null = null;
  while (Date.now() - start < timeoutMs) {
    const { status, json } = await api<JobView>(baseUrl, "GET", `/jobs/${jobId}`);
    if (status === 200) {
      last = json;
      if (json.status === "waiting_signal" && opts?.acceptWaiting) return json;
      if (TERMINAL.has(json.status) && json.status !== "waiting_signal") return json;
      if (json.status === "completed" || json.status === "failed" || json.status === "cancelled")
        return json;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`timeout polling job ${jobId}: ${JSON.stringify(last)}`);
}

export function normalizeJob(job: JobView) {
  return {
    feature: job.feature,
    status: job.status,
    result: job.result,
    error: job.error ?? null,
  };
}
