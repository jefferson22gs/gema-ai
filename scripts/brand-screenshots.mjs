// Revisão visual do rebranding: captura telas públicas em desktop e mobile, temas escuro e claro.
// Uso: com `npx next start -p 3100` rodando (sem .env.local), `node scripts/brand-screenshots.mjs [saida]`.
import { chromium, devices } from "playwright";
import { mkdirSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const out = process.argv[2] ?? "docs/screenshots/brand";
mkdirSync(out, { recursive: true });
const pages = [["home", "/"], ["entrar", "/entrar"], ["cadastro", "/cadastro"], ["demo", "/demo"], ["planos", "/planos"], ["404", "/nao-existe-xyz"], ["offline", "/offline"]];
const viewports = [["desktop", { viewport: { width: 1440, height: 900 } }], ["mobile", devices["Pixel 7"]]];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
for (const [vName, vOpts] of viewports) {
  for (const theme of ["dark", "light"]) {
    const ctx = await browser.newContext({ ...vOpts, colorScheme: theme });
    await ctx.addInitScript((t) => { try { localStorage.setItem("gema-theme", t); } catch {} }, theme);
    const page = await ctx.newPage();
    for (const [name, path] of pages) {
      await page.goto(base + path, { waitUntil: "networkidle" });
      await page.screenshot({ path: `${out}/${name}-${vName}-${theme}.png`, fullPage: false });
    }
    await ctx.close();
  }
}
await browser.close();
console.log("ok", out);
