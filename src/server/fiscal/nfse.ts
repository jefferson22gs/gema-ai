import { validCnpj, validCpf } from "@/lib/tax-id";

/**
 * FIS-01 — Rascunho de NFS-e validado no servidor, sem emissão.
 *
 * Emitir nota exige provedor fiscal homologado, certificado A1 da empresa e cadastro na prefeitura (BLK-08).
 * Até lá, o App Assessor só monta e valida o rascunho; `FiscalProvider.issue` do provedor padrão SEMPRE recusa, e nenhuma tela
 * ou ferramenta de IA pode declarar uma nota como autorizada sem o número e o protocolo devolvidos pelo provedor.
 *
 * Cálculo em centavos inteiros e alíquota em pontos-base (2,5% = 250), arredondamento meio-para-cima no centavo.
 * As regras são as gerais da NFS-e; alíquota e código de serviço válidos dependem do município e do contador.
 */
export interface NfseParty {
  name: string;
  taxId: string; // CPF ou CNPJ, só dígitos ou formatado
  email?: string | null;
  municipalityIbge?: string | null; // 7 dígitos
}

export interface NfseDraftInput {
  provider: NfseParty & { municipalRegistration?: string | null };
  customer: NfseParty;
  serviceCode: string; // item da lista de serviços (LC 116), ex.: "01.07"
  description: string;
  amountCents: number;
  deductionsCents?: number;
  issRateBp: number; // alíquota do ISS em pontos-base: 2% = 200 … 5% = 500
  issWithheld?: boolean; // ISS retido pelo tomador
  competenceDate: string; // AAAA-MM-DD
}

export interface NfseDraft {
  provider: { name: string; taxId: string; municipalRegistration: string | null; municipalityIbge: string | null };
  customer: { name: string; taxId: string; email: string | null; municipalityIbge: string | null };
  serviceCode: string;
  description: string;
  competenceDate: string;
  amountCents: number;
  deductionsCents: number;
  baseCents: number;
  issRateBp: number;
  issCents: number;
  issWithheld: boolean;
  netCents: number;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

const MIN_ISS_BP = 200; // LC 116/2003, art. 8º-A: alíquota mínima de 2%
const MAX_ISS_BP = 500; // LC 116/2003, art. 8º, II: alíquota máxima de 5%
const MAX_AMOUNT_CENTS = 100_000_000_000; // R$ 1 bilhão

function digits(v: string | null | undefined): string {
  return (v ?? "").replace(/\D/g, "");
}

function validTaxId(d: string): boolean {
  return d.length === 11 ? validCpf(d) : d.length === 14 ? validCnpj(d) : false;
}

function validDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** ISS = base × alíquota, arredondado meio-para-cima no centavo (inteiros, sem ponto flutuante). */
export function issCents(baseCents: number, rateBp: number): number {
  return Math.floor((baseCents * rateBp + 5_000) / 10_000);
}

/** Valida e calcula. Sem `issues` ⇒ rascunho pronto para revisão do contador (não emitido). */
export function buildNfseDraft(input: NfseDraftInput): { draft: NfseDraft | null; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  const add = (field: string, message: string) => issues.push({ field, message });

  const providerTax = digits(input.provider.taxId);
  if (providerTax.length !== 14 || !validCnpj(providerTax)) add("provider.taxId", "CNPJ do prestador inválido.");
  if (!input.provider.name?.trim()) add("provider.name", "Razão social do prestador obrigatória.");
  const customerTax = digits(input.customer.taxId);
  if (!validTaxId(customerTax)) add("customer.taxId", "CPF/CNPJ do tomador inválido.");
  if (!input.customer.name?.trim()) add("customer.name", "Nome do tomador obrigatório.");
  if (input.customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.customer.email)) add("customer.email", "E-mail do tomador inválido.");
  for (const [field, ibge] of [["provider.municipalityIbge", input.provider.municipalityIbge], ["customer.municipalityIbge", input.customer.municipalityIbge]] as const) {
    if (ibge && !/^\d{7}$/.test(ibge)) add(field, "Código IBGE do município deve ter 7 dígitos.");
  }
  if (!/^\d{2}\.\d{2}$/.test(input.serviceCode ?? "")) add("serviceCode", "Código do serviço no formato 00.00 (lista da LC 116).");
  const description = (input.description ?? "").trim();
  if (description.length < 5 || description.length > 2000) add("description", "Descrição do serviço entre 5 e 2000 caracteres.");
  if (!validDate(input.competenceDate ?? "")) add("competenceDate", "Data de competência inválida.");

  const amount = input.amountCents;
  const deductions = input.deductionsCents ?? 0;
  const amountOk = Number.isInteger(amount) && amount > 0 && amount <= MAX_AMOUNT_CENTS;
  if (!amountOk) add("amountCents", "Valor do serviço inválido.");
  if (!Number.isInteger(deductions) || deductions < 0) add("deductionsCents", "Deduções inválidas.");
  // Só compara com o valor quando ele é válido (senão o erro do valor já explica).
  else if (amountOk && deductions >= amount) add("deductionsCents", "Deduções não podem igualar ou superar o valor do serviço.");
  if (!Number.isInteger(input.issRateBp) || input.issRateBp < MIN_ISS_BP || input.issRateBp > MAX_ISS_BP) {
    add("issRateBp", "Alíquota do ISS deve estar entre 2% e 5% (confirme com o contador a do seu município).");
  }
  if (providerTax && providerTax === customerTax) add("customer.taxId", "Tomador não pode ser o próprio prestador.");

  if (issues.length) return { draft: null, issues };
  const base = amount - deductions;
  const iss = issCents(base, input.issRateBp);
  const withheld = Boolean(input.issWithheld);
  return {
    issues,
    draft: {
      provider: { name: input.provider.name.trim(), taxId: providerTax, municipalRegistration: input.provider.municipalRegistration?.trim() || null, municipalityIbge: input.provider.municipalityIbge ?? null },
      customer: { name: input.customer.name.trim(), taxId: customerTax, email: input.customer.email?.trim() || null, municipalityIbge: input.customer.municipalityIbge ?? null },
      serviceCode: input.serviceCode,
      description,
      competenceDate: input.competenceDate,
      amountCents: amount,
      deductionsCents: deductions,
      baseCents: base,
      issRateBp: input.issRateBp,
      issCents: iss,
      issWithheld: withheld,
      // Com retenção, o tomador recolhe o ISS e paga ao prestador o valor menos o imposto.
      netCents: withheld ? amount - iss : amount,
    },
  };
}

// ---------------------------------------------------------------- Provedor fiscal

export type IssueResult =
  | { status: "authorized"; number: string; verificationCode: string; protocol: string }
  | { status: "rejected"; reason: string }
  | { status: "not_configured"; reason: string };

export interface FiscalProvider {
  readonly name: string;
  /** Envia o rascunho ao provedor. Só "authorized" com número e protocolo do provedor conta como nota emitida. */
  issue(draft: NfseDraft, idempotencyKey: string): Promise<IssueResult>;
}

/** Provedor padrão enquanto não há contrato fiscal (BLK-08): nunca emite, nunca simula autorização. */
export class UnconfiguredFiscalProvider implements FiscalProvider {
  readonly name = "none";
  async issue(): Promise<IssueResult> {
    return { status: "not_configured", reason: "Emissão de NFS-e não configurada: falta provedor fiscal, certificado A1 e cadastro na prefeitura. O rascunho foi validado, mas nenhuma nota foi emitida." };
  }
}

/** Uma resposta só é aceita como nota emitida se trouxer número, código de verificação e protocolo. */
export function isAuthorized(r: IssueResult): r is Extract<IssueResult, { status: "authorized" }> {
  return r.status === "authorized" && Boolean(r.number?.trim() && r.verificationCode?.trim() && r.protocol?.trim());
}
