import { DomainError } from "../context";

/**
 * F1-07 — Autenticação em dois fatores (TOTP) via Supabase Auth MFA.
 *
 * O Supabase emite o JWT com `aal1` (senha) ou `aal2` (senha + código). Quem tem um fator TOTP VERIFICADO só acessa
 * o app em `aal2`: `nextLevel === "aal2"` com `currentLevel === "aal1"` significa "falta o código". A decisão fica
 * aqui, pura e testada; o cliente Supabase é injetado (interface mínima abaixo, compatível com `supabase.auth.mfa`).
 * O segredo TOTP e o QR só existem na resposta do cadastro: nunca são gravados no nosso banco nem registrados em log.
 */
export type Aal = "aal1" | "aal2" | (string & {});

export interface MfaFactor {
  id: string;
  factor_type: string;
  status: "verified" | "unverified" | (string & {});
  friendly_name?: string | null;
  created_at: string;
}

type Result<T> = Promise<{ data: T | null; error: { message: string } | null }>;

/** Subconjunto de `supabase.auth.mfa` usado pelo App Assessor (permite testar sem rede). */
export interface MfaClient {
  listFactors(): Result<{ all: MfaFactor[] }>;
  getAuthenticatorAssuranceLevel(): Result<{ currentLevel: Aal | null; nextLevel: Aal | null }>;
  enroll(params: { factorType: "totp"; friendlyName?: string; issuer?: string }): Result<{ id: string; totp: { qr_code: string; secret: string; uri: string } }>;
  challengeAndVerify(params: { factorId: string; code: string }): Result<unknown>;
  unenroll(params: { factorId: string }): Result<unknown>;
}

export type MfaGate = "ok" | "needs_code";

/** Decide se a sessão pode seguir. Sem informação (erro do provedor) ⇒ exige o código: falha fechada. */
export function mfaGate(levels: { currentLevel: Aal | null; nextLevel: Aal | null } | null): MfaGate {
  if (!levels) return "needs_code";
  return levels.nextLevel === "aal2" && levels.currentLevel !== "aal2" ? "needs_code" : "ok";
}

export const TOTP_CODE = /^\d{6}$/;
const MAX_FACTORS = 5;

export async function listTotpFactors(mfa: MfaClient): Promise<MfaFactor[]> {
  const { data, error } = await mfa.listFactors();
  if (error || !data) throw new DomainError("not_configured", "Não foi possível consultar a verificação em duas etapas agora.");
  return data.all.filter((f) => f.factor_type === "totp");
}

/** Inicia o cadastro: devolve o QR e o segredo para o titular adicionar no app autenticador. Nada é gravado aqui. */
export async function startTotpEnrollment(mfa: MfaClient, label: string): Promise<{ factorId: string; qrCode: string; secret: string }> {
  const existing = await listTotpFactors(mfa);
  if (existing.filter((f) => f.status === "verified").length >= MAX_FACTORS) {
    throw new DomainError("limit", "Limite de aplicativos autenticadores atingido. Remova um antes de adicionar outro.");
  }
  // Cadastro anterior não concluído é descartado (evita acúmulo de fatores "pendentes" sem uso).
  for (const f of existing.filter((x) => x.status !== "verified")) await mfa.unenroll({ factorId: f.id });
  const name = label.trim().slice(0, 40) || "Autenticador";
  const { data, error } = await mfa.enroll({ factorType: "totp", friendlyName: `${name} ${Date.now().toString(36)}`, issuer: "App Assessor" });
  if (error || !data) throw new DomainError("invalid", "Não foi possível iniciar o cadastro do autenticador.");
  return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
}

/** Confirma o código de 6 dígitos (cadastro ou login). Sucesso promove a sessão para aal2. */
export async function verifyTotp(mfa: MfaClient, factorId: string, code: string): Promise<void> {
  const c = code.replace(/\s/g, "");
  if (!TOTP_CODE.test(c)) throw new DomainError("invalid", "Digite os 6 números do aplicativo autenticador.");
  const { error } = await mfa.challengeAndVerify({ factorId, code: c });
  if (error) throw new DomainError("invalid", "Código incorreto ou expirado. Confira o horário do celular e tente o código atual.");
}

/**
 * Remove um autenticador. Exige sessão aal2 quando há fator verificado: quem só tem a senha (ex.: sessão roubada)
 * não consegue desligar o segundo fator.
 */
export async function removeTotp(mfa: MfaClient, factorId: string): Promise<void> {
  const { data } = await mfa.getAuthenticatorAssuranceLevel();
  const factors = await listTotpFactors(mfa);
  if (!factors.some((f) => f.id === factorId)) throw new DomainError("not_found", "Autenticador não encontrado.");
  if (factors.some((f) => f.status === "verified") && data?.currentLevel !== "aal2") {
    throw new DomainError("forbidden", "Confirme um código do autenticador antes de remover a verificação em duas etapas.");
  }
  const { error } = await mfa.unenroll({ factorId });
  if (error) throw new DomainError("invalid", "Não foi possível remover o autenticador agora.");
}
