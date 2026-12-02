import { afterEach, describe, expect, it } from 'vitest';
import { acceptsInbound } from '@/server/messaging/routing';
import { primaryWhatsApp } from '@/server/runtime';

const reset = () => { for (const k of ['WHATSAPP_PRIMARY_PROVIDER','EVOLUTION_API_URL','EVOLUTION_INSTANCE','EVOLUTION_INSTANCE_TOKEN','EVOLUTION_WEBHOOK_SECRET','WHAILEYS_API_URL','WHAILEYS_INSTANCE','WHAILEYS_TOKEN','WHAILEYS_WEBHOOK_SECRET']) delete process.env[k]; };
afterEach(reset);

describe('roteamento do número central', () => {
  it('aceita apenas o motor selecionado', () => {
    expect(acceptsInbound('evolution', 'evolution')).toBe(true);
    expect(acceptsInbound('baileys_whaileys', 'evolution')).toBe(false);
    expect(acceptsInbound('baileys_whaileys', 'inexistente')).toBe(false);
    expect(acceptsInbound('baileys_whaileys', undefined)).toBe(true);
  });

  it('não emite vínculo por outro motor quando o escolhido está incompleto', () => {
    reset();
    Object.assign(process.env, { WHATSAPP_PRIMARY_PROVIDER: 'evolution', WHAILEYS_API_URL: 'https://wh.test', WHAILEYS_INSTANCE: 'i', WHAILEYS_TOKEN: 't', WHAILEYS_WEBHOOK_SECRET: 's' });
    expect(primaryWhatsApp()).toBeNull();
    Object.assign(process.env, { EVOLUTION_API_URL: 'https://evo.test', EVOLUTION_INSTANCE: 'i', EVOLUTION_INSTANCE_TOKEN: 't', EVOLUTION_WEBHOOK_SECRET: 's' });
    expect(primaryWhatsApp()?.name).toBe('evolution');
  });
});
