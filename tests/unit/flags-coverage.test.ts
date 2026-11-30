import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * SEC-03: nenhuma feature flag pode aparecer no Super Admin como se controlasse algo sem que o código a consulte.
 * Toda flag criada nas migrations é lida no código (isEnabled / `integration.${provider}`) ou está declarada como
 * "sem efeito" na tela de configurações.
 */
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("cobertura das feature flags", () => {
  const migrations = readdirSync("supabase/migrations").map((f) => readFileSync(join("supabase/migrations", f), "utf8")).join("\n");
  const declared = new Set<string>();
  for (const block of migrations.matchAll(/insert into public\.feature_flags[\s\S]*?;/g)) {
    for (const m of block[0].matchAll(/\('([a-z0-9_.]+)'\s*,/g)) declared.add(m[1]);
  }
  const code = walk("src").map((f) => readFileSync(f, "utf8")).join("\n");
  const page = readFileSync("src/app/super-admin/configuracoes/page.tsx", "utf8");
  const withoutEffect = new Set([...(page.match(/FLAGS_WITHOUT_EFFECT = new Set\(\[([^\]]*)\]/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]));
  // Canais de WhatsApp: a rota comum consulta `integration.${provider.name}`.
  const dynamic = new Set(["integration.evolution", "integration.meta_cloud", "integration.baileys_whaileys"]);

  it("encontra as flags das migrations", () => {
    expect(declared.size).toBeGreaterThanOrEqual(10);
  });

  it("toda flag é consultada no código ou marcada como sem efeito", () => {
    const orphan = [...declared].filter((k) => !withoutEffect.has(k) && !dynamic.has(k) && !code.includes(`"${k}"`));
    expect(orphan).toEqual([]);
  });

  it("nenhuma flag marcada como sem efeito é, na verdade, consultada (lista não fica desatualizada)", () => {
    const stale = [...withoutEffect].filter((k) => code.split("\n").some((l) => l.includes(`"${k}"`) && !l.includes("FLAGS_WITHOUT_EFFECT")));
    expect(stale).toEqual([]);
  });
});
