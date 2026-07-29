import { sql } from "./db.js";

export async function waitForDurable(maxMs = 30000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    try {
      await sql.unsafe(`SELECT df.start('SELECT 1')`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/** futExpr must be a SQL expression building a durable graph (operators evaluated by PG). */
export async function dfStart(futExpr: string, label?: string): Promise<string> {
  for (let i = 0; i < 20; i++) {
    try {
      const q = label
        ? `SELECT df.start(${futExpr}, '${label.replace(/'/g, "''")}') AS id`
        : `SELECT df.start(${futExpr}) AS id`;
      const rows = await sql.unsafe<{ id: string }[]>(q);
      return rows[0]!.id;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("not yet initialized")) {
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      throw e;
    }
  }
  throw new Error("pg_durable worker not ready");
}

export async function dfStatus(id: string): Promise<string | null> {
  const rows = await sql<{ status: string | null }[]>`SELECT df.status(${id}) AS status`;
  return rows[0]?.status ?? null;
}

export async function dfResult(id: string): Promise<unknown> {
  const rows = await sql<{ result: unknown }[]>`SELECT df.result(${id}) AS result`;
  return rows[0]?.result;
}

export async function dfSignal(id: string, name: string, payload: unknown): Promise<void> {
  const data = JSON.stringify(payload ?? {});
  await sql.unsafe(
    `SELECT df.signal('${id.replace(/'/g, "''")}'::text, '${name.replace(/'/g, "''")}'::text, '${data.replace(/'/g, "''")}'::text)`,
  );
}

export async function dfCancel(id: string, reason = "cancelled"): Promise<void> {
  await sql`SELECT df.cancel(${id}, ${reason})`;
}

export function mapDfStatus(s: string | null): string {
  if (!s) return "pending";
  const lower = s.toLowerCase();
  if (lower.includes("complete") || lower === "succeeded") return "completed";
  if (lower.includes("fail")) return "failed";
  if (lower.includes("cancel")) return "cancelled";
  if (lower.includes("wait") || lower.includes("pending")) {
    if (lower.includes("wait")) return "waiting_signal";
    return "pending";
  }
  if (lower.includes("run")) return "running";
  return lower;
}
