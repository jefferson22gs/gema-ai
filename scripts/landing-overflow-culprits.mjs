// Lista os elementos mais externos que ultrapassam a largura da viewport (diagnóstico de scroll horizontal).
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://localhost:3100";
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
for (const w of (process.argv[2] ?? "320,768").split(",").map(Number)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${base}/`, { waitUntil: "networkidle" });
  const culprits = await page.evaluate((vw) => {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0) {
        const parent = el.parentElement?.getBoundingClientRect();
        if (!parent || parent.right <= vw + 1) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 70)} right=${Math.round(r.right)} w=${Math.round(r.width)}`);
      }
    }
    return out.slice(0, 8);
  }, w);
  console.log(`--- ${w}px`);
  console.log(culprits.join("\n"));
  await ctx.close();
}
await browser.close();
