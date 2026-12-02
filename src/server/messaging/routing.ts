import type { MessagingProviderName } from './types';

/** Sem seleção explícita, preserva o comportamento legado. Seleção inválida bloqueia o tráfego. */
export function acceptsInbound(provider: MessagingProviderName, preferred = process.env.WHATSAPP_PRIMARY_PROVIDER): boolean {
  const channel = preferred?.trim();
  return !channel || provider === channel;
}
