import { describe, expect, it } from "vitest";
import { UnconfiguredResearchProvider, isPublicHttpUrl, research, validateGroundedAnswer, type GroundedAnswer } from "@/server/research/grounding";

const TEXT = "O preço médio da diária em Gramado no feriado ficou entre R$ 450 e R$ 700 segundo dois portais de turismo.";
const ok = (over: Partial<GroundedAnswer> = {}): GroundedAnswer => ({
  text: TEXT,
  sources: [{ url: "https://exemplo-turismo.test/gramado", title: "Portal A" }, { url: "https://outro-portal.test/hoteis", title: "Portal B" }],
  supports: [{ segment: TEXT, sourceIndexes: [0, 1] }],
  ...over,
});

describe("pesquisa com fontes obrigatórias (RES-01)", () => {
  it("URL de fonte: só http(s) público, sem credencial, IP ou rede interna", () => {
    expect(isPublicHttpUrl("https://www.exemplo.com.br/a?b=1")).toBe(true);
    for (const bad of ["javascript:alert(1)", "ftp://x.com", "https://user:pw@x.com", "http://localhost/x", "http://10.0.0.1/", "http://[::1]/", "https://x.internal/", "nao-e-url"]) {
      expect(isPublicHttpUrl(bad), bad).toBe(false);
    }
  });

  it("resposta com fontes e trechos atribuídos é aceita", () => {
    expect(validateGroundedAnswer(ok())).toMatchObject({ status: "ok", sources: [{ title: "Portal A" }, { title: "Portal B" }] });
  });

  it("sem fonte, com fonte inválida ou com pouca cobertura: recusa", () => {
    expect(validateGroundedAnswer(ok({ sources: [] })).status).toBe("refused");
    expect(validateGroundedAnswer(ok({ sources: [{ url: "http://192.168.0.1/", title: null }], supports: [{ segment: TEXT, sourceIndexes: [0] }] })).status).toBe("refused");
    expect(validateGroundedAnswer(ok({ supports: [{ segment: TEXT.slice(0, 20), sourceIndexes: [0] }] }))).toMatchObject({ status: "refused", reason: expect.stringMatching(/não tem fonte/) });
    // Trecho atribuído só a fonte inválida não conta como coberto.
    expect(validateGroundedAnswer(ok({ sources: [{ url: "http://localhost/", title: null }, ...ok().sources], supports: [{ segment: TEXT, sourceIndexes: [0] }] })).status).toBe("refused");
  });

  it("link escrito no texto que não veio da pesquisa ⇒ recusa (link inventado)", () => {
    const text = `${TEXT} Veja https://site-inventado.test/promo.`;
    expect(validateGroundedAnswer(ok({ text, supports: [{ segment: text, sourceIndexes: [0] }] }))).toMatchObject({ status: "refused", reason: expect.stringMatching(/link/) });
    const real = `${TEXT} Fonte: https://exemplo-turismo.test/gramado.`;
    expect(validateGroundedAnswer(ok({ text: real, supports: [{ segment: real, sourceIndexes: [0] }] })).status).toBe("ok");
  });

  it("sem provedor configurado: diz que não está configurado, nunca responde de memória", async () => {
    expect(await research(new UnconfiguredResearchProvider(), "hotel em Gramado")).toMatchObject({ status: "not_configured" });
    expect(await research(new UnconfiguredResearchProvider(), "x")).toMatchObject({ status: "refused" });
  });
});
