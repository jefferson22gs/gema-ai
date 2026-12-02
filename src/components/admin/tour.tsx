"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, X } from "lucide-react";
import { tourFor, type TourDef } from "@/lib/admin/tours";
import { saveTourProgressAction } from "@/app/super-admin/academy/actions";

/**
 * Tour guiado próprio (sem biblioteca externa: zero script de terceiros, CSP estrita mantida).
 * Destaca elementos reais por `data-tour`, navega entre telas, rola até o alvo, aceita teclado (←/→/Esc),
 * respeita prefers-reduced-motion e pula com aviso o passo cujo elemento não existe para este administrador.
 * Progresso é salvo no servidor (admin_preferences.tour_progress). Nenhum passo executa ação.
 */
interface TourState { def: TourDef; index: number; skipped: string | null }
interface TourApi { start: (id: string, from?: number) => void; active: boolean }
const Ctx = createContext<TourApi>({ start: () => {}, active: false });
export const useTour = () => useContext(Ctx);

export function TourProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TourState | null>(null);
  const start = useCallback((id: string, from = 0) => {
    const def = tourFor(id);
    if (!def) return;
    setState({ def, index: Math.min(from, def.steps.length - 1), skipped: null });
  }, []);
  useEffect(() => {
    const onStart = (e: Event) => { const d = (e as CustomEvent<{ id: string; from?: number }>).detail; if (d?.id) start(d.id, d.from); };
    window.addEventListener("occ:tour", onStart);
    return () => window.removeEventListener("occ:tour", onStart);
  }, [start]);
  return (
    <Ctx.Provider value={{ start, active: Boolean(state) }}>
      {children}
      {state ? <TourOverlay state={state} setState={setState} /> : null}
    </Ctx.Provider>
  );
}

/** Dispara um tour de qualquer componente (ex.: Academy, modal de boas-vindas). */
export function startTour(id: string, from?: number) {
  window.dispatchEvent(new CustomEvent("occ:tour", { detail: { id, from } }));
}

function TourOverlay({ state, setState }: { state: TourState; setState: (s: TourState | null) => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const step = state.def.steps[state.index];
  // Rota do passo pode ter query (ex.: aba); compara caminho + parâmetros pedidos.
  const [stepPath, stepQuery = ""] = step.route.split("?");
  const atStep = stepPath === pathname && [...new URLSearchParams(stepQuery)].every(([k, v]) => search.get(k) === v);
  // Medidas e "não encontrado" são guardados com a chave do passo: ao trocar de passo, valores antigos são ignorados.
  const stepKey = `${state.def.id}:${state.index}`;
  const [found, setFound] = useState<{ key: string; rect: DOMRect | null; missing: boolean }>({ key: "", rect: null, missing: false });
  const rect = found.key === stepKey ? found.rect : null;
  const missing = found.key === stepKey && found.missing;
  const setRect = (r: DOMRect) => setFound({ key: stepKey, rect: r, missing: false });
  const setMissing = () => setFound({ key: stepKey, rect: null, missing: true });
  const dialog = useRef<HTMLDivElement>(null);
  const last = state.index === state.def.steps.length - 1;

  const persist = useCallback((status: "in_progress" | "paused" | "completed", index: number) => {
    void saveTourProgressAction(state.def.id, status, index).catch(() => {});
  }, [state.def.id]);

  // Navega até a tela do passo quando necessário.
  useEffect(() => {
    if (!atStep) router.push(step.route);
  }, [atStep, step.route, router]);

  // Localiza o elemento (aguarda a tela carregar; desiste em ~2,5 s e avisa).
  useLayoutEffect(() => {
    if (!atStep) return;
    if (!step.anchor) return;
    let tries = 0;
    let raf = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const find = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(step.anchor!)}"]`);
      const visible = el && el.getClientRects().length > 0;
      if (el && visible) {
        el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
        setTimeout(() => setRect(el.getBoundingClientRect()), reduce ? 0 : 300);
        return;
      }
      if (++tries < 25) raf = window.setTimeout(find, 100) as unknown as number;
      else setMissing();
    };
    find();
    const onResize = () => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${CSS.escape(step.anchor!)}"]`);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => { clearTimeout(raf); window.removeEventListener("resize", onResize); window.removeEventListener("scroll", onResize, true); };
  }, [step.anchor, atStep, stepKey]); // eslint-disable-line react-hooks/exhaustive-deps -- setRect/setMissing derivam de stepKey

  useEffect(() => { dialog.current?.focus(); }, [state.index]);

  const go = (delta: number) => {
    const index = Math.max(0, Math.min(state.index + delta, state.def.steps.length - 1));
    persist("in_progress", index);
    setState({ ...state, index, skipped: null });
  };
  const finish = () => { persist("completed", state.def.steps.length); setState(null); };
  const pause = () => { persist("paused", state.index); setState(null); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); pause(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); if (last) finish(); else go(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const pad = 8;
  const box = rect ? { top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  // Cartão: abaixo do alvo se couber, senão acima; no celular, sempre na base da tela.
  const mobile = typeof window !== "undefined" && window.innerWidth < 640;
  const cardStyle: React.CSSProperties = !box || mobile
    ? { left: "50%", bottom: mobile ? 16 : undefined, top: mobile ? undefined : "50%", transform: mobile ? "translateX(-50%)" : "translate(-50%, -50%)" }
    : box.top + box.height + 260 < window.innerHeight
      ? { top: box.top + box.height + 12, left: Math.min(Math.max(16, box.left), window.innerWidth - 376) }
      : { top: Math.max(16, box.top - 252), left: Math.min(Math.max(16, box.left), window.innerWidth - 376) };

  return (
    <div className="fixed inset-0 z-[80]" aria-live="polite">
      {box ? (
        <div aria-hidden className="pointer-events-none fixed rounded-xl ring-2 ring-gold transition-all duration-200 motion-reduce:transition-none"
          style={{ ...box, boxShadow: "0 0 0 9999px rgb(2 8 23 / 0.62)" }} />
      ) : <div aria-hidden className="fixed inset-0 bg-[rgb(2_8_23/0.62)]" />}
      <div
        ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-body"
        className="fixed w-[min(360px,calc(100vw-32px))] rounded-2xl border border-border bg-bg-elevated p-5 shadow-card outline-none"
        style={cardStyle}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gold">{state.def.title} · {state.index + 1} de {state.def.steps.length}</p>
          <button type="button" onClick={pause} className="-m-1 grid size-7 place-items-center rounded-md text-muted hover:text-fg" aria-label="Pausar tour (Esc)"><X className="size-4" /></button>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={1} aria-valuemax={state.def.steps.length} aria-valuenow={state.index + 1} aria-label="Progresso do tour">
          <div className="h-full bg-gold" style={{ width: `${((state.index + 1) / state.def.steps.length) * 100}%` }} />
        </div>
        <h2 id="tour-title" className="mt-3 text-base font-semibold text-fg">{step.title}</h2>
        <div id="tour-body" className="mt-1.5 space-y-2 text-sm text-muted">
          <p>{step.body}</p>
          {step.how ? <p><span className="font-medium text-fg">Como fazer: </span>{step.how}</p> : null}
          {step.caution ? <p className="rounded-lg bg-warning-soft px-3 py-2 text-fg"><span className="font-medium">Cuidado: </span>{step.caution}</p> : null}
          {missing ? <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs">Este item não está visível agora (tela vazia, sem permissão ou tamanho de tela). Siga para o próximo passo.</p> : null}
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          <button type="button" onClick={pause} className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg"><Pause className="size-3.5" />Pausar</button>
          <div className="flex gap-2">
            <button type="button" onClick={() => go(-1)} disabled={state.index === 0} className="inline-flex h-9 items-center gap-1 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg disabled:opacity-40"><ChevronLeft className="size-4" />Anterior</button>
            {last
              ? <button type="button" onClick={finish} className="inline-flex h-9 items-center rounded-lg bg-gold px-3 text-sm font-medium text-on-gold">Concluir</button>
              : <button type="button" onClick={() => go(1)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-gold px-3 text-sm font-medium text-on-gold">Próximo<ChevronRight className="size-4" /></button>}
          </div>
        </div>
      </div>
    </div>
  );
}
