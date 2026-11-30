import { describe, expect, it } from "vitest";
import { mfaGate, removeTotp, startTotpEnrollment, verifyTotp, type MfaClient, type MfaFactor } from "@/server/auth/mfa";

/** Fake do `supabase.auth.mfa` (somente teste): guarda fatores e o nível de garantia da sessão. */
function fakeMfa(opts: { factors?: MfaFactor[]; level?: "aal1" | "aal2"; validCode?: string } = {}) {
  const factors = [...(opts.factors ?? [])];
  let level = opts.level ?? "aal1";
  const calls: string[] = [];
  const client: MfaClient = {
    async listFactors() { return { data: { all: factors }, error: null }; },
    async getAuthenticatorAssuranceLevel() {
      const next = factors.some((f) => f.status === "verified") ? "aal2" : "aal1";
      return { data: { currentLevel: level, nextLevel: next }, error: null };
    },
    async enroll() {
      calls.push("enroll");
      const f: MfaFactor = { id: `f${factors.length + 1}`, factor_type: "totp", status: "unverified", created_at: "2026-11-30T00:00:00Z" };
      factors.push(f);
      return { data: { id: f.id, totp: { qr_code: "<svg/>", secret: "SEGREDO-TOTP-FAKE", uri: "otpauth://totp/x" } }, error: null };
    },
    async challengeAndVerify({ factorId, code }) {
      calls.push(`verify:${code}`);
      if (code !== (opts.validCode ?? "123456")) return { data: null, error: { message: "invalid" } };
      const f = factors.find((x) => x.id === factorId)!;
      f.status = "verified";
      level = "aal2";
      return { data: {}, error: null };
    },
    async unenroll({ factorId }) {
      calls.push(`unenroll:${factorId}`);
      factors.splice(factors.findIndex((f) => f.id === factorId), 1);
      return { data: {}, error: null };
    },
  };
  return { client, factors, calls, level: () => level };
}

describe("verificação em duas etapas (F1-07)", () => {
  it("portão: com fator verificado e sessão só com senha, exige o código; erro do provedor falha fechado", () => {
    expect(mfaGate({ currentLevel: "aal1", nextLevel: "aal1" })).toBe("ok");
    expect(mfaGate({ currentLevel: "aal1", nextLevel: "aal2" })).toBe("needs_code");
    expect(mfaGate({ currentLevel: "aal2", nextLevel: "aal2" })).toBe("ok");
    expect(mfaGate(null)).toBe("needs_code");
  });

  it("cadastro: QR e segredo só na resposta; código correto verifica e promove a sessão", async () => {
    const m = fakeMfa();
    const r = await startTotpEnrollment(m.client, "Celular");
    expect(r).toMatchObject({ factorId: "f1", qrCode: "<svg/>", secret: "SEGREDO-TOTP-FAKE" });
    await expect(verifyTotp(m.client, r.factorId, "12a456")).rejects.toThrow(/6 números/);
    await expect(verifyTotp(m.client, r.factorId, "000000")).rejects.toThrow(/incorreto/);
    await verifyTotp(m.client, r.factorId, "123 456"); // espaço digitado é aceito
    expect(m.factors[0].status).toBe("verified");
    expect(m.level()).toBe("aal2");
  });

  it("novo cadastro descarta o pendente anterior (sem acumular fatores não usados)", async () => {
    const m = fakeMfa({ factors: [{ id: "old", factor_type: "totp", status: "unverified", created_at: "x" }] });
    await startTotpEnrollment(m.client, "Celular novo");
    expect(m.calls).toEqual(["unenroll:old", "enroll"]);
    expect(m.factors.map((f) => f.id)).not.toContain("old");
  });

  it("remover exige sessão com o 2º fator quando ele está ativo (senha roubada não desliga o MFA)", async () => {
    const verified: MfaFactor = { id: "v1", factor_type: "totp", status: "verified", created_at: "x" };
    const weak = fakeMfa({ factors: [{ ...verified }], level: "aal1" });
    await expect(removeTotp(weak.client, "v1")).rejects.toThrow(/Confirme um código/);
    expect(weak.factors).toHaveLength(1);
    const strong = fakeMfa({ factors: [{ ...verified }], level: "aal2" });
    await removeTotp(strong.client, "v1");
    expect(strong.factors).toHaveLength(0);
    await expect(removeTotp(strong.client, "nao-existe")).rejects.toThrow(/não encontrado/);
  });
});

describe("redirecionamento pós-login (safeNext do login e do 2º fator)", () => {
  it("aceita só caminhos internos bem formados", async () => {
    const src = (await import("node:fs")).readFileSync("src/app/(auth)/actions.ts", "utf8");
    const body = src.match(/function safeNext\(next: FormDataEntryValue \| null\): string \{([\s\S]*?)\n\}/)?.[1];
    expect(body).toBeTruthy();
    const safeNext = new Function("next", body!.replace(/: string/g, "")) as (n: unknown) => string;
    for (const ok of ["/app", "/app/financas", "/app/x?y=1", "/super-admin", "/convite/abc"]) expect(safeNext(ok)).toBe(ok);
    for (const bad of ["/apple", "/app//evil.com", "//evil.com", "https://evil.com", "/app\evil.com", "/appx", ""]) expect(safeNext(bad)).toBe("/app");
  });
});
