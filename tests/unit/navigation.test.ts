import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_NAV, APP_NAV_SECONDARY, MOBILE_NAV } from "@/components/app/nav-items";

/** UX-01: navegação sem link quebrado, assistente central no mobile e todo módulo alcançável pelo celular. */
const pageFor = (href: string) => `src/app${href}/page.tsx`;

describe("navegação (UX-01)", () => {
  const all = [...APP_NAV, ...APP_NAV_SECONDARY, ...MOBILE_NAV];

  it("todo item de menu aponta para uma página que existe", () => {
    const missing = all.map((i) => i.href).filter((h) => !existsSync(pageFor(h)));
    expect(missing).toEqual([]);
  });

  it("todo ícone usado no menu está registrado (senão some ou quebra)", () => {
    const nav = readFileSync("src/components/app/nav.tsx", "utf8");
    const registered = new Set([...(nav.match(/const ICONS = \{([\s\S]*?)\};/)?.[1] ?? "").matchAll(/(\w+):/g)].map((m) => m[1]));
    expect(all.map((i) => i.icon).filter((ic) => !registered.has(ic))).toEqual([]);
  });

  it("barra mobile: 5 itens com o assistente central destacado e o atalho Mais", () => {
    expect(MOBILE_NAV).toHaveLength(5);
    const center = MOBILE_NAV[2] as { href: string; primary?: boolean };
    expect(center).toMatchObject({ href: "/app/assistente", primary: true });
    expect(MOBILE_NAV.map((i) => i.href)).toContain("/app/mais");
  });

  it("todo módulo do menu lateral é alcançável no celular (barra ou página Mais)", () => {
    const mais = readFileSync("src/app/app/mais/page.tsx", "utf8");
    const excluded = [...(mais.match(/\.includes\(i\.href\)/) ? (mais.match(/\[([^\]]*)\]\.includes\(i\.href\)/)?.[1] ?? "") : "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const inBar = new Set<string>(MOBILE_NAV.map((i) => i.href));
    // Os que a página Mais esconde precisam estar na barra; os demais aparecem na página Mais.
    expect(excluded.filter((h) => !inBar.has(h))).toEqual([]);
    expect(mais).toContain("APP_NAV_SECONDARY");
  });

  it("sem itens duplicados no menu lateral", () => {
    const hrefs = [...APP_NAV, ...APP_NAV_SECONDARY].map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
