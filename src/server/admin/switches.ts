import "server-only";
import { db } from "@/lib/db";
import type { AiModel } from "../ai/model";
import { isEnabled } from "./control";
import { loadPlatformSettings } from "./settings";

/**
 * Chaves do Super Admin aplicadas nos pontos de entrada (efeito real, sem deploy). Cada função lê a flag
 * `integration.<nome>` (cache de 30 s) e devolve a dependência ou null — o restante do código já trata null como
 * "não configurado" com mensagem clara. Desligar NUNCA apaga dados nem credenciais.
 */
export const SWITCHES = {
  gemini: "integration.gemini",
  google: "integration.google",
  resend: "integration.resend",
  brevo: "integration.brevo",
  asaas: "integration.asaas",
  mercadopago: "integration.mercadopago",
  pluggy: "integration.pluggy",
  evolution: "integration.evolution",
  baileys_whaileys: "integration.baileys_whaileys",
  meta_cloud: "integration.meta_cloud",
} as const;

export async function integrationOn(name: keyof typeof SWITCHES): Promise<boolean> {
  return isEnabled(db, SWITCHES[name]);
}

/** Modelo de IA só se a chave "integration.gemini" estiver ligada. */
export async function gatedModel<T extends AiModel | null>(model: T): Promise<T | null> {
  if (!model) return null;
  return (await integrationOn("gemini")) ? model : null;
}

export async function gatedFactory<T>(factory: T | undefined): Promise<T | undefined> {
  if (!factory) return undefined;
  return (await integrationOn("gemini")) ? factory : undefined;
}

export async function gated<T>(name: keyof typeof SWITCHES, dep: T | null): Promise<T | null> {
  if (!dep) return null;
  return (await integrationOn(name)) ? dep : null;
}

/** Carrega configurações do painel (motor do WhatsApp etc.) antes de decidir rotas no request/job. */
export async function loadAdminSettings() {
  await loadPlatformSettings(db);
}
