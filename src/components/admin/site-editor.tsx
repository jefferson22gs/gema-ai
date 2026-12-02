"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Monitor, Plus, Smartphone, Tablet, Trash2 } from "lucide-react";
import { splitHeadline } from "@/lib/marketing/headline";
import { ActionForm, F, inputCls } from "./action-form";
import { siteDraftAction } from "@/app/super-admin/occ-actions";
import type { SiteContent } from "@/server/admin/site-content";

const SECTION_LABEL: Record<string, string> = {
  hero: "Abertura (sempre visível)", whatsapp: "WhatsApp", assessores: "Assessores", funcionalidades: "Funcionalidades e demonstração",
  familia_empresa: "Família e empresa", seguranca: "Segurança", plano: "Plano (preço vem do sistema)", faq: "Perguntas frequentes",
};
const WIDTH = { desktop: "100%", tablet: "768px", mobile: "375px" } as const;

/** Editor estruturado: só texto e links validados no servidor; nada de HTML. Salva como rascunho versionado. */
export function SiteEditor({ initial, priceLabel }: { initial: SiteContent; priceLabel: string }) {
  const [c, setC] = useState<SiteContent>(initial);
  const [device, setDevice] = useState<keyof typeof WIDTH>("desktop");
  const set = <K extends keyof SiteContent>(k: K, v: SiteContent[K]) => setC((x) => ({ ...x, [k]: v }));
  const move = (i: number, d: -1 | 1) => {
    const s = [...c.sections];
    const j = i + d;
    if (j < 1 || j >= s.length || i < 1) return; // abertura fica sempre no topo
    [s[i], s[j]] = [s[j], s[i]];
    set("sections", s);
  };
  const [first, rest] = splitHeadline(c.hero.headline);
  return (
    <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
      <ActionForm action={siteDraftAction} submit="Salvar rascunho" tour="site-editor">
        <input type="hidden" name="content" value={JSON.stringify(c)} />
        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Abertura</legend>
          <F label="Chamada acima do título"><input value={c.hero.eyebrow} maxLength={60} onChange={(e) => set("hero", { ...c.hero, eyebrow: e.target.value })} className={inputCls} /></F>
          <F label="Headline" hint="A frase após o primeiro ponto final aparece destacada em verde."><input value={c.hero.headline} maxLength={120} onChange={(e) => set("hero", { ...c.hero, headline: e.target.value })} className={inputCls} /></F>
          <F label="Subheadline"><textarea value={c.hero.subheadline} rows={3} maxLength={300} onChange={(e) => set("hero", { ...c.hero, subheadline: e.target.value })} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" /></F>
          <div className="grid gap-3 sm:grid-cols-2">
            <F label="Botão principal (vai para cadastro)"><input value={c.hero.primaryCta} maxLength={40} onChange={(e) => set("hero", { ...c.hero, primaryCta: e.target.value })} className={inputCls} /></F>
            <F label="Botão secundário (vai para demonstração)"><input value={c.hero.secondaryCta} maxLength={40} onChange={(e) => set("hero", { ...c.hero, secondaryCta: e.target.value })} className={inputCls} /></F>
          </div>
        </fieldset>

        <fieldset className="space-y-2 rounded-xl border border-border p-4" data-tour="site-sections">
          <legend className="px-1 text-sm font-semibold">Seções (ordem e visibilidade)</legend>
          <p className="text-xs text-subtle">A ordem é aplicada nas próximas versões do layout; hoje a visibilidade já vale no site.</p>
          <ul className="space-y-1.5">
            {c.sections.map((s, i) => (
              <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={s.visible} disabled={s.id === "hero"} onChange={(e) => set("sections", c.sections.map((x) => (x.id === s.id ? { ...x, visible: e.target.checked } : x)))} />
                  {SECTION_LABEL[s.id]}
                </label>
                <span className="flex gap-1">
                  <button type="button" disabled={i <= 1} onClick={() => move(i, -1)} className="grid size-7 place-items-center rounded text-muted hover:text-fg disabled:opacity-30" aria-label={`Subir ${SECTION_LABEL[s.id]}`}><ArrowUp className="size-4" /></button>
                  <button type="button" disabled={i === 0 || i === c.sections.length - 1} onClick={() => move(i, 1)} className="grid size-7 place-items-center rounded text-muted hover:text-fg disabled:opacity-30" aria-label={`Descer ${SECTION_LABEL[s.id]}`}><ArrowDown className="size-4" /></button>
                </span>
              </li>
            ))}
          </ul>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Faixa de aviso</legend>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.banner.enabled} onChange={(e) => set("banner", { ...c.banner, enabled: e.target.checked })} />Mostrar faixa no topo</label>
          <F label="Texto"><input value={c.banner.text} maxLength={140} onChange={(e) => set("banner", { ...c.banner, text: e.target.value })} className={inputCls} /></F>
          <F label="Link (opcional)" hint="Caminho do site (/planos) ou https://"><input value={c.banner.href} maxLength={300} onChange={(e) => set("banner", { ...c.banner, href: e.target.value })} className={inputCls} /></F>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">Perguntas frequentes adicionais</legend>
          {c.faq.map((f, i) => (
            <div key={i} className="space-y-2 rounded-lg bg-surface-2 p-3">
              <F label={`Pergunta ${i + 1}`}><input value={f.q} maxLength={160} onChange={(e) => set("faq", c.faq.map((x, j) => (j === i ? { ...x, q: e.target.value } : x)))} className={inputCls} /></F>
              <F label="Resposta"><textarea value={f.a} rows={2} maxLength={800} onChange={(e) => set("faq", c.faq.map((x, j) => (j === i ? { ...x, a: e.target.value } : x)))} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" /></F>
              <button type="button" onClick={() => set("faq", c.faq.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-xs text-danger"><Trash2 className="size-3.5" />Remover</button>
            </div>
          ))}
          <button type="button" disabled={c.faq.length >= 40} onClick={() => set("faq", [...c.faq, { q: "", a: "" }])} className="inline-flex items-center gap-1 text-sm text-gold"><Plus className="size-4" />Adicionar pergunta</button>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-semibold">SEO e redes</legend>
          <F label={`Título (${c.seo.title.length}/80)`}><input value={c.seo.title} maxLength={80} onChange={(e) => set("seo", { ...c.seo, title: e.target.value })} className={inputCls} /></F>
          <F label={`Meta description (${c.seo.description.length}/170)`}><textarea value={c.seo.description} rows={2} maxLength={170} onChange={(e) => set("seo", { ...c.seo, description: e.target.value })} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" /></F>
          <F label="Imagem Open Graph (URL https ou /caminho)"><input value={c.seo.ogImage} maxLength={300} onChange={(e) => set("seo", { ...c.seo, ogImage: e.target.value })} className={inputCls} /></F>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["instagram", "linkedin", "youtube", "email"] as const).map((k) => (
              <F key={k} label={k === "email" ? "E-mail de contato" : k[0].toUpperCase() + k.slice(1)}><input value={c.social[k]} onChange={(e) => set("social", { ...c.social, [k]: e.target.value })} className={inputCls} /></F>
            ))}
          </div>
          <F label="Nota do rodapé"><input value={c.footerNote} maxLength={240} onChange={(e) => set("footerNote", e.target.value)} className={inputCls} /></F>
        </fieldset>
        <F label="Descrição desta versão (opcional)"><input name="note" maxLength={300} className={inputCls} placeholder="ex.: headline nova para campanha de dezembro" /></F>
      </ActionForm>

      <div className="xl:sticky xl:top-20 xl:self-start" data-tour="site-preview">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-sm font-semibold">Pré-visualização do rascunho</p>
          <div className="flex gap-1 rounded-lg border border-border p-1" role="group" aria-label="Tamanho da prévia">
            {([["desktop", Monitor], ["tablet", Tablet], ["mobile", Smartphone]] as const).map(([d, I]) => (
              <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)} className={`grid size-8 place-items-center rounded ${device === d ? "bg-gold-soft text-fg" : "text-muted"}`} aria-label={d}><I className="size-4" /></button>
            ))}
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl border border-border bg-bg">
          <div className="mx-auto transition-[width] motion-reduce:transition-none" style={{ width: WIDTH[device], maxWidth: "100%" }}>
            {c.banner.enabled && c.banner.text ? <div className="bg-gold-soft px-3 py-1.5 text-center text-xs">{c.banner.text}</div> : null}
            <div className="bg-[#0b1f4b] px-6 py-10 text-white">
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#86efac]">{c.hero.eyebrow}</p>
              <p className={`mt-3 font-semibold leading-tight ${device === "mobile" ? "text-2xl" : "text-3xl"}`}>{first}{rest ? <><br /><span className="text-[#86efac]">{rest}</span></> : null}</p>
              <p className="mt-3 text-sm text-[#c9d6f2]">{c.hero.subheadline}</p>
              <div className="mt-5 flex flex-wrap gap-2 text-xs"><span className="rounded-lg bg-[#22c55e] px-3 py-2 font-medium text-[#0b1f4b]">{c.hero.primaryCta}</span><span className="rounded-lg border border-white/30 px-3 py-2">{c.hero.secondaryCta}</span></div>
            </div>
            <ul className="space-y-1 p-4 text-xs text-muted">
              {c.sections.slice(1).map((s) => <li key={s.id} className={s.visible ? "" : "line-through opacity-50"}>{SECTION_LABEL[s.id]}{s.id === "plano" ? ` — ${priceLabel}` : ""}</li>)}
            </ul>
          </div>
        </div>
        <p className="mt-2 text-xs text-subtle">Prévia simplificada. O preço vem do plano oficial ({priceLabel}) e não é editável aqui.</p>
      </div>
    </div>
  );
}
