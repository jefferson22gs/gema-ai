import { afterEach, describe, expect, it, vi } from "vitest";
import { runIntegrationChecks } from "@/server/admin/integration-checks";

/** Central de Integrações: status real, sem vazar segredo nem corpo de resposta do provedor. */
const SECRET = "re_SEGREDO_zq9_naoPodeAparecer";
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("teste de conexão das integrações", () => {
  it("sem variáveis: não configurado, sem chamar rede", async () => {
    for (const k of ["RESEND_API_KEY", "GEMINI_API_KEY", "WHAILEYS_API_URL", "META_WABA_PHONE_NUMBER_ID", "PLUGGY_CLIENT_ID", "ASAAS_API_KEY", "GOOGLE_CLIENT_ID"]) vi.stubEnv(k, "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const r = await runIntegrationChecks();
    expect(r.every((c) => c.result === "nao_configurado")).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("credencial recusada vira 'falhou' com diagnóstico curto; segredo e corpo nunca aparecem", async () => {
    vi.stubEnv("RESEND_API_KEY", SECRET);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: `bad key ${SECRET}` }), { status: 401 })));
    const r = await runIntegrationChecks();
    const resend = r.find((c) => c.key === "Resend")!;
    expect(resend).toMatchObject({ result: "falhou", detail: "credencial recusada (HTTP 401)" });
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("provedor ok e queda de rede são distinguidos", async () => {
    vi.stubEnv("RESEND_API_KEY", SECRET);
    vi.stubEnv("GEMINI_API_KEY", "g-key");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("resend")) return new Response("{}", { status: 200 });
      throw new TypeError("fetch failed");
    }));
    const r = await runIntegrationChecks();
    expect(r.find((c) => c.key === "Resend")).toMatchObject({ result: "ok" });
    expect(r.find((c) => c.key === "Gemini")).toMatchObject({ result: "falhou", detail: "erro de rede" });
  });
});
