import postgres from "postgres";

export const sql = postgres(
  process.env.DATABASE_URL ?? "postgres://postgres:secret@localhost:5435/postgres",
  { max: 10 },
);
