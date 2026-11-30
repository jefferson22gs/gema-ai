import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** APP-01: o wrapper nativo nunca relaxa segurança nem aponta para domínio inventado. */
describe("configuração do app nativo (Capacitor)", () => {
  const cfg = JSON.parse(readFileSync("capacitor.config.json", "utf8"));
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));

  it("só HTTPS, sem depuração remota nem navegação para terceiros", () => {
    expect(cfg.server.cleartext).toBe(false);
    expect(cfg.server.url).toMatch(/^https:\/\//);
    expect(cfg.server.allowNavigation).toEqual([]);
    expect(cfg.android.webContentsDebuggingEnabled).toBe(false);
    expect(cfg.android.allowMixedContent).toBe(false);
    expect(cfg.ios.limitsNavigationsToAppBoundDomains).toBe(true);
  });

  it("domínio de produção continua placeholder explícito até ser definido (não inventar)", () => {
    // Quando o domínio real for configurado, trocar esta asserção por ele — nunca por um domínio presumido.
    expect(cfg.server.url).toContain("REPLACE_WITH_PRODUCTION_DOMAIN");
  });

  it("identidade coerente com o PWA", () => {
    expect(cfg.appName).toBe(manifest.short_name);
    expect(cfg.appId).toMatch(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/);
    expect(cfg.plugins.SplashScreen.backgroundColor).toBe(manifest.background_color);
  });
});
