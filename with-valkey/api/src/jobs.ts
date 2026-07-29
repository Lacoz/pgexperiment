import type { FeatureId } from "@shopops/shared/schemas/features.js";

type JobStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "waiting_signal";
import { redis } from "./valkey.js";

const STREAM = "jobs:stream";

export type JobHash = {
  feature: FeatureId;
  status: JobStatus;
  result?: unknown;
  error?: string | null;
  payload?: unknown;
};

function jobKey(id: string) {
  return `job:${id}`;
}

function signalKey(id: string) {
  return `signal:${id}`;
}

export async function createJob(feature: FeatureId, payload: unknown = {}): Promise<string> {
  const id = `${feature.slice(0, 4)}-${crypto.randomUUID().slice(0, 8)}`;
  const payloadStr = JSON.stringify(payload);
  await redis.hset(jobKey(id), {
    feature,
    status: "pending",
    result: "",
    error: "",
    payload: payloadStr,
  });
  await redis.xadd(STREAM, "*", "jobId", id, "feature", feature, "payload", payloadStr);
  return id;
}

export async function getJob(id: string): Promise<JobHash | null> {
  const raw = await redis.hgetall(jobKey(id));
  if (!raw.feature) return null;
  let result: unknown = undefined;
  if (raw.result) {
    try {
      result = JSON.parse(raw.result);
    } catch {
      result = raw.result;
    }
  }
  let payload: unknown = undefined;
  if (raw.payload) {
    try {
      payload = JSON.parse(raw.payload);
    } catch {
      payload = raw.payload;
    }
  }
  return {
    feature: raw.feature as FeatureId,
    status: raw.status as JobStatus,
    result: result === "" ? undefined : result,
    error: raw.error || null,
    payload,
  };
}

export async function patchJob(
  id: string,
  patch: Partial<{ status: JobStatus; result: unknown; error: string | null }>,
): Promise<void> {
  const fields: Record<string, string> = {};
  if (patch.status !== undefined) fields.status = patch.status;
  if (patch.error !== undefined) fields.error = patch.error ?? "";
  if (patch.result !== undefined) {
    fields.result = patch.result === undefined ? "" : JSON.stringify(patch.result);
  }
  if (Object.keys(fields).length > 0) {
    await redis.hset(jobKey(id), fields);
  }
}

export async function signalJob(id: string, name: string, payload: unknown): Promise<void> {
  await redis.lpush(signalKey(id), JSON.stringify({ name, payload }));
}

export async function cancelJob(id: string): Promise<void> {
  await redis.hset(jobKey(id), { status: "cancelled", cancelled: "1" });
}
