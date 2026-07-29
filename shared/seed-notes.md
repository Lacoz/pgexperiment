# ShopOps seed data

Deterministic fixtures shared by all variants:

| Entity | IDs / values |
|--------|----------------|
| customers | `c1`…`c10` (10 rows) |
| products | `sku-apple`, `sku-banana`, `sku-cherry` (stock 100/50/25) |
| orders | `order-1001`…`order-1010` with totals |
| drain queue | `work_queue` preloaded with 5 pending items for drain demo |
| KYC subject | `subject-ok`, `subject-bad` |
| cart | `cart-demo` starts empty |

Seed SQL: `*/sql/001_schema.sql` + `*/sql/002_seed.sql` (mirrored).
