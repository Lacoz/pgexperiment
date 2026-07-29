import postgres from "postgres";

export const sql = postgres(
  process.env.DATABASE_URL ?? "postgres://postgres:secret@localhost:5434/postgres",
  { max: 10 },
);
