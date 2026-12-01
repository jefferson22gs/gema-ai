"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight, Bot, Briefcase, CalendarClock, CheckSquare, FileText, FolderKanban, Plane, Repeat, Search, ShoppingCart, User, Wallet, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface Hit {
  kind: string;
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

const ICON: Record<string, typeof Search> = {
  page: ArrowRight, transaction: Wallet, task: CheckSquare, project: FolderKanban, event: CalendarClock, contact: User,
  document: FileText, conversation: Bot, automation: Zap, shopping: ShoppingCart, habit: Repeat, crm: Briefcase, trip: Plane,
};

/**
 * Busca global: Ctrl+K / ⌘K abre a busca global. Padrão de combobox acessível (ARIA 1.2): setas navegam,
 * Enter abre, Esc fecha; o foco volta para quem abriu.
 */
export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);
  const listId = useId();

  const close = useCallback(() => {
    setOpen(false);
    (opener.current as HTMLElement | null)?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        opener.current = document.activeElement;
        setOpen((o) => !o);
      }
    };
    const onOpen = () => { opener.current = document.activeElement; setOpen(true); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("gema:command", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("gema:command", onOpen); };
  }, []);

  useEffect(() => {
    if (open) setTimeout(() => input.current?.focus(), 0);
  }, [open]);

  // Busca com espera curta (debounce) e cancelamento de respostas antigas.
  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal });
        const body = (await r.json()) as { hits?: Hit[]; error?: string };
        if (!r.ok) throw new Error(body.error ?? "Falha na busca.");
        setHits(body.hits ?? []);
        setError(null);
        setActive(0);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : "Falha na busca.");
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 160);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [term, open]);

  const go = (h: Hit | undefined) => {
    if (!h) return;
    setOpen(false);
    setTerm("");
    router.push(h.href);
  };

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label="Busca global" className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-card">
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 text-subtle" aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={hits[active] ? `${listId}-${active}` : undefined}
            aria-autocomplete="list"
            aria-label="Buscar no App Assessor"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); close(); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(hits[active]); }
            }}
            placeholder="Buscar lançamentos, tarefas, compromissos, telas…"
            className="h-12 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
            maxLength={80}
          />
          <kbd className="rounded border border-border px-1.5 text-[10px] text-subtle">Esc</kbd>
        </div>
        <ul id={listId} role="listbox" aria-label="Resultados" className="max-h-[50vh] overflow-y-auto p-2">
          {hits.map((h, i) => {
            const Icon = ICON[h.kind] ?? ArrowRight;
            return (
              <li key={`${h.kind}:${h.id}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}
                onMouseEnter={() => setActive(i)} onClick={() => go(h)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm", i === active ? "bg-surface-2 text-fg" : "text-muted")}>
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{h.title}</span>
                {h.subtitle ? <span className="shrink-0 text-xs text-subtle">{h.subtitle}</span> : null}
              </li>
            );
          })}
        </ul>
        <p className="border-t border-border px-4 py-2 text-xs text-subtle" aria-live="polite">
          {error ?? (loading ? "Buscando…" : term.trim().length >= 2 && hits.length === 0 ? "Nada encontrado." : "↑↓ navegar · Enter abrir · Ctrl+K fechar")}
        </p>
      </div>
    </div>
  );
}

/** Botão visível para abrir a busca (mobile e quem não usa atalhos). */
export function CommandButton() {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event("gema:command"))}
      className="flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg" aria-label="Abrir busca (Ctrl+K)">
      <Search className="size-4" aria-hidden />
      <span className="hidden md:inline">Buscar</span>
      <kbd className="hidden rounded border border-border px-1 text-[10px] md:inline">Ctrl K</kbd>
    </button>
  );
}
