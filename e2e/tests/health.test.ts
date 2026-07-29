import { describe, expect, it } from "vitest";
import { getVariants } from "../helpers/variants.js";
import { api } from "../helpers/client.js";

describe.each(getVariants())("health @ $name", (v) => {
  it("GET /health", async () => {
    const { status, json } = await api<{ ok: boolean; variant: string }>(
      v.baseUrl,
      "GET",
      "/health",
    );
    expect(status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.variant).toBeTruthy();
  });

  it("GET /features lists 20", async () => {
    const { status, json } = await api<{ features: { id: string }[] }>(
      v.baseUrl,
      "GET",
      "/features",
    );
    expect(status).toBe(200);
    expect(json.features.length).toBe(20);
  });
});
