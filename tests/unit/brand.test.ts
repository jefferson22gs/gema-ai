import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BRAND } from "@/lib/brand";
import { renderTemplate } from "@/server/email/templates";
import { AGENT_BY_KEY } from "@/server/ai/agents";
import { systemInstruction } from "@/server/ai/orchestrator";
import { extractLinkCode } from "@/server/messaging/verification";

/** Rebranding App Assessor: identidade pública única, sem resíduo da marca antiga e sem renomear o que é técnico. */
describe("identidade App Assessor", () => {
  it("tokens oficiais do kit", () => {
    // O kit (Appassessor/04-sistema/tokens.json) fica fora do git; estes valores são a cópia versionada dele.
    expect(BRAND).toMatchObject({ name: "App Assessor", slogan: "Seu assessor pessoal, financeiro e empresarial, sempre com você.", domain: "appassessor.com.br", developer: "Código Base" });
    expect(BRAND.colors).toEqual({
      navy: "#0B1F4B", primary: "#2563FF", sky: "#60A5FA", green: "#22C55E", mint: "#86EFAC",
      surface: "#F3F4F6", white: "#FFFFFF", successText: "#166534",
    });
  });

  it("nenhum texto de marca antiga em src/ (exceto identificadores técnicos documentados)", () => {
    const allowed = [
      /gemaOrigin/, // extendedProperties do Google Agenda: id técnico de eventos já sincronizados
      /"GEMA-…"|\(APP\|GEMA\)|GEMA-"|legado "GEMA/, // prefixo legado do código de vínculo
      /x-gema-signature/, // header de webhook de billing (contrato com o provedor)
      /gema-ai/, // instância Evolution e chaves técnicas
      /"Gema"/, // migration/comentários sobre o nome antigo
    ];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|css)$/.test(name)) {
          readFileSync(p, "utf8").split("\n").forEach((line, i) => {
            if (/\bGEMA\b|\bGema\b/.test(line) && !allowed.some((re) => re.test(line))) offenders.push(`${p}:${i + 1}`);
          });
        }
      }
    };
    walk("src");
    expect(offenders).toEqual([]);
  });

  it("PWA, Capacitor e metadados usam a marca e as cores oficiais", () => {
    const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
    expect(manifest.short_name).toBe("App Assessor");
    expect(manifest.theme_color).toBe(BRAND.colors.navy);
    expect(manifest.background_color).toBe(BRAND.colors.navy);
    const cap = JSON.parse(readFileSync("capacitor.config.json", "utf8"));
    expect(cap.appName).toBe("App Assessor");
    expect(cap.appId).toBe("br.com.codigobase.gemaai"); // id de loja não muda sem decisão: trocar quebra atualização do app
    const layout = readFileSync("src/app/layout.tsx", "utf8");
    expect(layout).toMatch(/Inter\(/);
    expect(layout).toContain("/brand/og-image.png");
  });

  it("e-mail transacional com marca, slogan e sem cores antigas", () => {
    const e = renderTemplate("welcome", { name: "Ana" }, "https://app.exemplo.test");
    expect(e.subject).toBe("Bem-vindo ao App Assessor");
    expect(e.html).toContain("App Assessor");
    expect(e.html).toContain(BRAND.slogan);
    expect(e.html).toContain(BRAND.colors.navy);
    expect(e.html).not.toMatch(/B8A177|111318|GEMA/i);
    expect(e.text).toContain("— App Assessor");
  });

  it("assistente: nome padrão novo, mas nome personalizado pelo usuário é respeitado", () => {
    expect(AGENT_BY_KEY.get("orchestrator")!.name).toBe(BRAND.assistantName);
    const ctx = { userId: "u", workspaceId: "w", timezone: "America/Sao_Paulo", now: new Date("2026-11-30T12:00:00Z") } as Parameters<typeof systemInstruction>[0];
    expect(systemInstruction(ctx)).toContain(`Você é ${BRAND.assistantName}, assessor executivo do App Assessor`);
    expect(systemInstruction(ctx, "Gema")).toContain("Você é Gema, assessor executivo do App Assessor");
  });

  it("código de vínculo do WhatsApp: novo prefixo APP e legado GEMA aceito", () => {
    expect(extractLinkCode("APP 1234 5678")).toBe("APP-1234-5678");
    expect(extractLinkCode("GEMA-1234-5678")).toBe("GEMA-1234-5678");
  });
});
