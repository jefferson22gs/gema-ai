import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getDefaultModel, getModelFactory } from "./ai/model";
import { GoogleApiGateway } from "./integrations/google/gateway";
import type { GoogleOAuthConfig } from "./integrations/google/oauth";
import { EvolutionProvider } from "./messaging/evolution";
import { MetaCloudProvider } from "./messaging/meta";
import type { MessagingProvider } from "./messaging/types";
import { WhaileysProvider } from "./messaging/whaileys";
import { PluggyProvider } from "./open-finance/pluggy";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { PutObject } from "./services/documents";
import { cachedSetting, loadPlatformSettings } from "./admin/settings";

/** Composição das dependências reais de produção (cada uma null quando não configurada). */
export function googleConfig(): GoogleOAuthConfig | null {
  const clientId = env.googleClientId();
  const clientSecret = env.googleClientSecret();
  const redirectUri = env.googleRedirectUri();
  const encryptionKey = env.oauthEncryptionKey();
  if (!clientId || !clientSecret || !redirectUri || !encryptionKey) return null;
  return { clientId, clientSecret, redirectUri, encryptionKey };
}

export function googleGateway() {
  const cfg = googleConfig();
  return cfg ? new GoogleApiGateway(db, cfg) : null;
}

export function evolutionProvider(): EvolutionProvider | null {
  const baseUrl = env.evolutionApiUrl();
  const instanceToken = env.evolutionInstanceToken();
  const instance = env.evolutionInstance();
  const webhookSecret = env.evolutionWebhookSecret();
  if (!baseUrl || !instanceToken || !instance || !webhookSecret) return null;
  return new EvolutionProvider({ baseUrl, instanceToken, instance, webhookSecret, interactiveEnabled: process.env.EVOLUTION_INTERACTIVE === "true" });
}

export function metaProvider(): MetaCloudProvider | null {
  const phoneNumberId = env.metaPhoneNumberId();
  const accessToken = env.metaAccessToken();
  const appSecret = env.metaAppSecret();
  if (!phoneNumberId || !accessToken || !appSecret) return null;
  return new MetaCloudProvider({ phoneNumberId, accessToken, appSecret });
}

export function bankProvider(): PluggyProvider | null {
  const clientId = env.pluggyClientId();
  const clientSecret = env.pluggyClientSecret();
  if (!clientId || !clientSecret) return null;
  return new PluggyProvider({ clientId, clientSecret, webhookSecret: env.pluggyWebhookSecret() ?? null });
}

export function whaileysProvider(): WhaileysProvider | null {
  const apiUrl = env.whaileysApiUrl();
  const instance = env.whaileysInstance();
  const token = env.whaileysToken();
  const webhookSecret = env.whaileysWebhookSecret();
  if (!apiUrl || !instance || !token || !webhookSecret) return null;
  return new WhaileysProvider({ apiUrl, instance, token, webhookSecret });
}

/**
 * Canal WhatsApp para saída. Ordem: Meta Cloud API (oficial) > Whaileys > Evolution.
 * Cada número verificado fica vinculado ao provedor que enviou o código (channel_accounts.provider).
 */
export function primaryWhatsApp(): MessagingProvider | null {
  // Códigos de vínculo e saída precisam usar o mesmo motor do número pareado.
  // Com escolha explícita, não emita códigos em outro provedor se faltarem credenciais.
  switch (selectedWhatsAppProvider()) {
    case 'evolution': return evolutionProvider();
    case 'baileys_whaileys': return whaileysProvider();
    case 'meta_cloud': return metaProvider();
    case undefined: case '': return metaProvider() ?? whaileysProvider() ?? evolutionProvider();
    default: return null;
  }
}

/**
 * Motor escolhido: configuração do Super Admin (platform_settings, carregada no request) tem prioridade sobre a
 * variável de ambiente. "auto" ou vazio = ordem legada (Meta > Whaileys > Evolution).
 */
export function selectedWhatsAppProvider(): string | undefined {
  const admin = cachedSetting("whatsapp.primary_provider");
  if (admin && admin !== "auto") return admin;
  if (admin === "auto") return undefined;
  return process.env.WHATSAPP_PRIMARY_PROVIDER?.trim() || undefined;
}

/** Versão assíncrona: garante a configuração mais recente do painel antes de escolher o motor. */
export async function primaryWhatsAppFresh(): Promise<MessagingProvider | null> {
  await loadPlatformSettings(db);
  const p = primaryWhatsApp();
  if (!p) return null;
  const { isEnabled } = await import('./admin/control');
  return await isEnabled(db, `integration.${p.name}`, false) ? p : null;
}

export function aiModel() {
  return getDefaultModel();
}

export function aiModelFactory() {
  return getModelFactory();
}

/** Gravação no bucket privado `documents` (service role). undefined sem Supabase configurado. */
export function documentStorage(): { put: PutObject; remove: (path: string) => Promise<void> } | undefined {
  const admin = createSupabaseAdminClient();
  if (!admin) return undefined;
  return {
    put: async (path, bytes, contentType) => !(await admin.storage.from("documents").upload(path, bytes, { contentType, upsert: false })).error,
    remove: async (path) => {
      const result = await admin.storage.from("documents").remove([path]);
      if (result.error) throw new Error("Falha ao limpar arquivo não vinculado.");
    },
  };
}
