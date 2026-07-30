export type Variant = {
  id: string;
  name: string;
  baseUrl: string;
};

const ALL: Variant[] = [
  {
    id: "pg-durable",
    name: "with-pg-durable",
    baseUrl: process.env.BASE_URL_PG_DURABLE ?? "http://localhost:3001",
  },
  {
    id: "without",
    name: "without-pg-durable",
    baseUrl: process.env.BASE_URL_WITHOUT ?? "http://localhost:3002",
  },
  {
    id: "valkey",
    name: "with-valkey",
    baseUrl: process.env.BASE_URL_VALKEY ?? "http://localhost:3003",
  },
  {
    id: "aws",
    name: "with-aws-serverless",
    baseUrl: process.env.BASE_URL_AWS ?? "http://localhost:3004",
  },
  {
    id: "pg-durable-elixir",
    name: "with-pg-durable-elixir",
    baseUrl: process.env.BASE_URL_PG_DURABLE_ELIXIR ?? "http://localhost:3005",
  },
  {
    id: "without-elixir",
    name: "without-pg-durable-elixir",
    baseUrl: process.env.BASE_URL_WITHOUT_ELIXIR ?? "http://localhost:3006",
  },
];

export function getVariants(): Variant[] {
  const filter = (
    process.env.VARIANTS ??
    "pg-durable,without,valkey,aws,pg-durable-elixir,without-elixir"
  )
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return ALL.filter((v) => filter.includes(v.id));
}
