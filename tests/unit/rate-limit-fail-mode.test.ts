import { afterEach, describe, expect, it, vi } from "vitest";

/** SEC-03: comportamento do limitador quando o banco cai — aberto por padrão, fechado se o operador pedir. */
vi.mock("@/lib/db", () => ({
  db: { asService: async () => { throw new Error("banco fora"); } },
  isDatabaseConfigured: () => true,
}));

describe("rate limit com banco indisponível", () => {
  afterEach(() => { delete process.env.RATE_LIMIT_FAIL_CLOSED; });

  it("padrão: libera (não derruba login e webhooks num incidente)", async () => {
    const { rateLimit } = await import("@/server/http");
    expect(await rateLimit("x", 1)).toBe(true);
  });

  it("RATE_LIMIT_FAIL_CLOSED=true: recusa", async () => {
    process.env.RATE_LIMIT_FAIL_CLOSED = "true";
    const { rateLimit } = await import("@/server/http");
    expect(await rateLimit("x", 1)).toBe(false);
  });
});
