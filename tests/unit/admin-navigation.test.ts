import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerHelp } from "@/lib/admin/help";
import { ADMIN_ITEMS, ADMIN_NAV, currentAdminItem, searchAdminPages } from "@/lib/admin/navigation";
import { TOURS, tourFor } from "@/lib/admin/tours";
import { ADMIN_PERMISSIONS, hasAdminPermission } from "@/server/admin/permissions";

/** V7: menu, busca, tours e ajuda apontam para telas e elementos que EXISTEM (nada decorativo). */
const pagePath = (href: string) => join("src/app", href.split("?")[0], "page.tsx");
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : []; });
const code = [...walk("src/app/super-admin"), ...walk("src/components/admin")].map((f) => readFileSync(f, "utf8")).join("\n");

describe("navegação do Control Center", () => {
  it("todo item do menu aponta para uma página real", () => {
    const missing = ADMIN_ITEMS.filter((i) => !existsSync(pagePath(i.href))).map((i) => i.href);
    expect(missing).toEqual([]);
  });

  it("toda página do Super Admin está no menu (nenhuma tela órfã)", () => {
    const pages = walk("src/app/super-admin").filter((f) => f.endsWith("page.tsx")).map((f) => f.replace(/\\/g, "/").replace("src/app", "").replace("/page.tsx", "") || "/");
    const linked = new Set(ADMIN_ITEMS.map((i) => i.href.split("?")[0]));
    const orphans = pages.filter((p) => !p.includes("[") && !linked.has(p));
    expect(orphans).toEqual([]);
  });

  it("8 categorias, sem item duplicado, cada uma com permissão conhecida", () => {
    expect(ADMIN_NAV).toHaveLength(8);
    const hrefs = ADMIN_ITEMS.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const i of ADMIN_ITEMS) expect(ADMIN_PERMISSIONS).toContain(i.permission);
  });

  it("breadcrumb escolhe o item mais específico", () => {
    expect(currentAdminItem("/super-admin")?.item.label).toBe("Visão geral");
    expect(currentAdminItem("/super-admin/ia/prompts")?.item.label).toBe("Prompts e playground");
    expect(currentAdminItem("/super-admin/clientes/123")?.item.label).toBe("Clientes");
  });

  it("busca é acento-insensível e respeita a permissão do papel", () => {
    const owner = (p: (typeof ADMIN_PERMISSIONS)[number]) => hasAdminPermission("super_admin", "active", p);
    const marketing = (p: (typeof ADMIN_PERMISSIONS)[number]) => hasAdminPermission("marketing", "active", p);
    expect(searchAdminPages("cortesia", owner).map((i) => i.href)).toContain("/super-admin/clientes");
    expect(searchAdminPages("permissao", owner).map((i) => i.href)).toContain("/super-admin/equipe");
    expect(searchAdminPages("", marketing).some((i) => i.href === "/super-admin/equipe")).toBe(false);
    expect(searchAdminPages("landing", marketing).map((i) => i.href)).toContain("/super-admin/site");
  });
});

describe("tours guiados", () => {
  it("toda tela do menu tem tour contextual", () => {
    const without = ADMIN_ITEMS.map((i) => i.href.split("?")[0]).filter((h) => !tourFor(h));
    expect(without).toEqual([]);
  });

  it("tour inicial cobre os 18 tópicos pedidos", () => {
    expect(TOURS.inicial.steps).toHaveLength(18);
  });

  it("cada âncora usada por um tour existe como data-tour no código (âncora estável, não classe CSS)", () => {
    const anchors = new Set(Object.values(TOURS).flatMap((t) => t.steps.map((s) => s.anchor)).filter(Boolean) as string[]);
    const missing = [...anchors].filter((a) => !code.includes(`data-tour="${a}"`) && !code.includes(`tour="${a}"`));
    expect(missing).toEqual([]);
  });

  it("todo passo vai para uma rota real", () => {
    const routes = new Set(Object.values(TOURS).flatMap((t) => t.steps.map((s) => s.route)));
    expect([...routes].filter((r) => !existsSync(pagePath(r)))).toEqual([]);
  });

  it("nenhum passo de tour executa ação: tours não importam server actions de operação", () => {
    const tour = readFileSync("src/components/admin/tour.tsx", "utf8");
    expect(tour).not.toMatch(/clientAction|priceAction|teamAction|sitePublishAction|applyClientAction/);
    expect(tour).toContain("saveTourProgressAction");
  });
});

describe("assistente de ajuda", () => {
  it("responde as perguntas típicas com a tela e o tour corretos", () => {
    expect(answerHelp("Como configuro o WhatsApp?")).toMatchObject({ href: "/super-admin/whatsapp?aba=conexao", tour: "/super-admin/whatsapp" });
    expect(answerHelp("Como libero uma cortesia?")?.href).toBe("/super-admin/clientes");
    expect(answerHelp("Por que o webhook foi rejeitado?")?.answer).toMatch(/segurança/);
    expect(answerHelp("Onde altero a landing page?")?.href).toBe("/super-admin/site");
    expect(answerHelp("Como configuro a Pluggy?")?.external).toMatch(/contrato/);
    expect(answerHelp("Como sei quanto estou gastando com Gemini?")?.href).toBe("/super-admin/ia");
    expect(answerHelp("Onde vejo meus assinantes?")?.href).toBe("/super-admin/clientes");
    expect(answerHelp("xx")).toBeNull();
  });

  it("toda resposta aponta para tela existente", () => {
    for (const q of ["whatsapp", "cortesia", "webhook", "site", "pluggy", "gemini", "preço", "asaas", "email", "mfa", "equipe", "mrr", "vender"]) {
      const a = answerHelp(q);
      expect(a, q).not.toBeNull();
      expect(existsSync(pagePath(a!.href)), q).toBe(true);
    }
  });
});
