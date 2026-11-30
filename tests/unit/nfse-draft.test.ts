import { describe, expect, it } from "vitest";
import { UnconfiguredFiscalProvider, buildNfseDraft, isAuthorized, issCents, type NfseDraftInput } from "@/server/fiscal/nfse";
import { validCnpj, validCpf } from "@/lib/tax-id";

// CNPJ/CPF fictícios com dígito verificador válido (gerados para teste; não pertencem a ninguém real conhecido).
const CNPJ = "11.222.333/0001-81";
const CPF = "529.982.247-25";

const base = (over: Partial<NfseDraftInput> = {}): NfseDraftInput => ({
  provider: { name: "Empresa Exemplo Ltda", taxId: CNPJ, municipalityIbge: "3550308" },
  customer: { name: "Cliente Exemplo", taxId: CPF, email: "cliente@exemplo.test" },
  serviceCode: "01.07",
  description: "Suporte técnico em informática",
  amountCents: 150_000,
  issRateBp: 250,
  competenceDate: "2026-11-30",
  ...over,
});

describe("rascunho de NFS-e (FIS-01)", () => {
  it("dígitos verificadores de CPF e CNPJ", () => {
    expect(validCnpj("11222333000181")).toBe(true);
    expect(validCnpj("11222333000182")).toBe(false);
    expect(validCnpj("11111111111111")).toBe(false);
    expect(validCpf("52998224725")).toBe(true);
    expect(validCpf("52998224724")).toBe(false);
  });

  it("calcula base, ISS (meio-para-cima no centavo) e líquido, com e sem retenção", () => {
    expect(issCents(150_000, 250)).toBe(3_750);
    expect(issCents(101, 250)).toBe(3); // 2,525 → 3
    expect(issCents(99, 250)).toBe(2); // 2,475 → 2
    const { draft, issues } = buildNfseDraft(base({ deductionsCents: 50_000 }));
    expect(issues).toEqual([]);
    expect(draft).toMatchObject({ baseCents: 100_000, issCents: 2_500, netCents: 150_000, issWithheld: false });
    expect(buildNfseDraft(base({ issWithheld: true })).draft).toMatchObject({ issCents: 3_750, netCents: 146_250 });
    expect(draft!.provider.taxId).toBe("11222333000181");
  });

  it("aponta cada campo inválido em PT-BR, sem calcular nada", () => {
    const { draft, issues } = buildNfseDraft(base({
      provider: { name: "", taxId: CPF }, customer: { name: "X", taxId: "123", email: "x@" },
      serviceCode: "107", description: "abc", amountCents: 0, issRateBp: 600, competenceDate: "2026-02-30",
    }));
    expect(draft).toBeNull();
    expect(issues.map((i) => i.field).sort()).toEqual([
      "amountCents", "competenceDate", "customer.email", "customer.taxId", "description", "issRateBp", "provider.name", "provider.taxId", "serviceCode",
    ]);
  });

  it("alíquota fora de 2%–5%, deduções ≥ valor e tomador igual ao prestador são recusados", () => {
    expect(buildNfseDraft(base({ issRateBp: 199 })).issues[0].field).toBe("issRateBp");
    expect(buildNfseDraft(base({ deductionsCents: 150_000 })).issues[0].field).toBe("deductionsCents");
    expect(buildNfseDraft(base({ customer: { name: "Mesma", taxId: CNPJ } })).issues[0].message).toMatch(/próprio prestador/);
  });

  it("sem provedor fiscal: nunca emite nem simula autorização", async () => {
    const { draft } = buildNfseDraft(base());
    const r = await new UnconfiguredFiscalProvider().issue();
    expect(r.status).toBe("not_configured");
    expect(isAuthorized(r)).toBe(false);
    expect(draft).not.toBeNull();
    // Resposta "autorizada" sem número/protocolo não conta como nota emitida.
    expect(isAuthorized({ status: "authorized", number: "", verificationCode: "x", protocol: "y" })).toBe(false);
    expect(isAuthorized({ status: "authorized", number: "123", verificationCode: "ABC", protocol: "P-1" })).toBe(true);
  });
});
