import { cachedSetting } from '../admin/settings';
import type { MessagingProviderName } from './types';

/** Motor escolhido no Super Admin (se carregado) ou no ambiente. "auto" = sem restrição. */
function preferredProvider(): string | undefined {
  const admin = cachedSetting('whatsapp.primary_provider');
  if (admin === 'auto') {
    const configured = (...keys: string[]) => keys.every(k => Boolean(process.env[k]?.trim()));
    if (configured('META_WABA_PHONE_NUMBER_ID','META_WHATSAPP_ACCESS_TOKEN','META_APP_SECRET')) return 'meta_cloud';
    if (configured('WHAILEYS_API_URL','WHAILEYS_INSTANCE','WHAILEYS_TOKEN','WHAILEYS_WEBHOOK_SECRET')) return 'baileys_whaileys';
    if (configured('EVOLUTION_API_URL','EVOLUTION_INSTANCE','EVOLUTION_INSTANCE_TOKEN','EVOLUTION_WEBHOOK_SECRET')) return 'evolution';
    return 'none';
  }
  if (admin) return admin;
  return process.env.WHATSAPP_PRIMARY_PROVIDER;
}

/** Sem seleção explícita, preserva o comportamento legado. Seleção inválida bloqueia o tráfego. */
export function acceptsInbound(provider: MessagingProviderName, preferred = preferredProvider()): boolean {
  const channel = preferred?.trim();
  return !channel || provider === channel;
}
