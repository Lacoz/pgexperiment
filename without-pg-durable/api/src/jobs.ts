import { sql } from "./db.js";

export type JobRow = {
  id: string;
  feature: string;
  payload: Record<string, unknown>;
  status: string;
  result: unknown;
  error: string | null;
};

export async function createJob(
  feature: string,
  payload: Record<string, unknown> = {},
): Promise<string> {
  const id = `job-${crypto.randomUUID().slice(0, 12)}`;
  await sql`
    INSERT INTO job_queue (id, feature, payload)
    VALUES (${id}, ${feature}, ${sql.json(payload as never)})
  `;
  return id;
}

export async function getJob(id: string): Promise<JobRow | undefined> {
  const rows = await sql<JobRow[]>`
    SELECT id, feature, payload, status, result, error
    FROM job_queue
    WHERE id = ${id}
  `;
  return rows[0];
}

export async function signalJob(
  id: string,
  name: string,
  payload: Record<string, unknown>,
): Promise<void> {
  await sql`
    INSERT INTO job_signals (job_id, signal_name, payload, received_at)
    VALUES (${id}, ${name}, ${sql.json(payload as never)}, now())
    ON CONFLICT (job_id) DO UPDATE SET
      signal_name = EXCLUDED.signal_name,
      payload = EXCLUDED.payload,
      received_at = now()
  `;
}

export async function cancelJob(id: string): Promise<boolean> {
  const rows = await sql`
    UPDATE job_queue
    SET status = 'cancelled', updated_at = now()
    WHERE id = ${id} AND status IN ('pending', 'running', 'waiting_signal')
    RETURNING id
  `;
  return rows.length > 0;
}
