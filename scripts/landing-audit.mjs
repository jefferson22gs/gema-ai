// Auditoria visual da landing: overflow horizontal por largura + capturas. Uso: servidor em :3100 e
// `node scripts/landing-audit.mjs [saida]`.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const out = process.argv[2] ?? ".shots-v6";
mkdirSync(out, { recursive: true });
const widths = [320, 375, 390, 430, 768, 1024, 1440, 1920];
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const lines = [];
for (const w of widths) {
  for (const theme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, colorScheme: theme });
    await ctx.addInitScript((t) => { try { localStorage.setItem("gema-theme", t); } catch {} }, theme);
    const page = await ctx.newPage();
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    lines.push(`${w}px ${theme} overflow=${overflow}`);
    if ((w === 375 || w === 1440) && theme === "light") await page.screenshot({ path: `${out}/home-${w}-${theme}.png`, fullPage: true });
    if (w === 1440 && theme === "dark") await page.screenshot({ path: `${out}/home-${w}-${theme}.png`, fullPage: false });
    await ctx.close();
  }
}
await browser.close();
console.log(lines.join("\n"));
