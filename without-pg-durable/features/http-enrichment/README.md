# http-enrichment (without-pg-durable)

Worker performs a real `fetch` to `ENRICHER_URL` (mock-enricher service) and persists enrichment with `source: 'mock'`.

Unlike pg_durable's allowlist-restricted `df.http()`, outbound HTTP lives in application code.
