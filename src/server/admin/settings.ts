import type { Database } from "@/lib/db/types";
import { DomainError } from "@/server/context";
import { assertAdminPermission } from "./permissions";

/**
 * Configurações de plataforma editáveis no Super Admin, sem deploy. Só valores NÃO secretos (lista fechada abaixo);
 * credenciais continuam exclusivamente no ambiente do servidor. Leitura com cache curto por instância.
 */
export const PLATFORM_SETTINGS = {
  "whatsapp.primary_provider": { label: "Motor do número central", values: ["evolution", "baileys_whaileys", "meta_cloud", "auto"] as string[] },
  "whatsapp.public_number": { label: "Número público do WhatsApp", pattern: /^\+?[1-9]\d{9,14}$/ },
  "email.primary_provider": { label: "Provedor principal de e-mail", values: ["resend", "brevo"] as string[] },
} as const;
export type PlatformSettingKey = keyof typeof PLATFORM_SETTINGS;

const TTL_MS = 30_000;
let cache: { at: number; values: Map<string, string> } | null = null;
// Teste/fallback síncrono: última leitura conhecida (preenchida por loadPlatformSettings).
let snapshot = new Map<string, string>();

export function resetSettingsCache() {
  cache = null;
}

export async function loadPlatformSettings(db: Database): Promise<Map<string, string>> {
  if (!cache || Date.now() - cache.at > TTL_MS) {
    try {
      const rows = await db.asService((q) => q.query<{ key: string; value: string }>("select key, value from platform_settings"));
      cache = { at: Date.now(), values: new Map(rows.map((r) => [r.key, r.value])) };
      snapshot = cache.values;
    } catch {
      return snapshot; // banco indisponível: mantém a última configuração conhecida
    }
  }
  return cache.values;
}

/** Valor já carregado (síncrono). Use depois de `loadPlatformSettings` no mesmo request. */
export function cachedSetting(key: PlatformSettingKey): string | undefined {
  return snapshot.get(key);
}

export function validateSetting(key: string, raw: string): string {
  if (!(key in PLATFORM_SETTINGS)) throw new DomainError("invalid", "Configuração desconhecida.");
  const spec = PLATFORM_SETTINGS[key as PlatformSettingKey] as { values?: string[]; pattern?: RegExp };
  const value = raw.trim().replace(/[\s()-]/g, key === "whatsapp.public_number" ? "" : "$&");
  if (spec.values && !spec.values.includes(value)) throw new DomainError("invalid", "Valor não permitido.");
  if (spec.pattern && !spec.pattern.test(value)) throw new DomainError("invalid", "Formato inválido (ex.: +5511999998888).");
  return value;
}

/** Grava com auditoria. Só `settings.manage` (Owner) altera; vale em até 30 s em todas as instâncias. */
export async function setPlatformSetting(db: Database, adminId: string, key: string, raw: string): Promise<string> {
  await assertAdminPermission(db, adminId, "settings.manage");
  const value = validateSetting(key, raw);
  await db.asService(async (q) => {
    const [before] = await q.query<{ value: string }>("select value from platform_settings where key = $1", [key]);
    await q.query(
      `insert into platform_settings (key, value, updated_by, updated_at) values ($1, $2, $3, now())
       on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
      [key, value, adminId],
    );
    await q.query(
      "insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.setting.changed', 'platform_setting', $2, $3)",
      [adminId, key, JSON.stringify({ before: before?.value ?? null, after: value })],
    );
  });
  resetSettingsCache();
  return value;
}
