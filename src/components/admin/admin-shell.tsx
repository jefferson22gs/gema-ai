"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  Activity, ArrowLeftRight, BadgeCheck, Building2, ChartLine, ChevronDown, ChevronsLeft, ChevronsRight, CircleHelp, CreditCard,
  Filter, GraduationCap, Handshake, KeyRound, Landmark, LayoutDashboard, LayoutTemplate, LifeBuoy, LogOut, Mail, Menu, MessageCircle,
  PenLine, Plug, Radio, Receipt, Search, Settings, Shield, Sparkles, Star, Tag, Users, Wallet, X, Zap,
} from "lucide-react";
import { BrandMark } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { ADMIN_NAV, currentAdminItem, searchAdminPages, type AdminNavItem } from "@/lib/admin/navigation";
import { cn } from "@/lib/utils";
import type { AdminPermission } from "@/server/admin/permissions";
import { TourProvider, useTour } from "./tour";

const ICONS: Record<string, typeof Search> = {
  dashboard: LayoutDashboard, wallet: Wallet, receipt: Receipt, chart: ChartLine, users: Users, credit: CreditCard, tag: Tag,
  handshake: Handshake, message: MessageCircle, lifebuoy: LifeBuoy, mail: Mail, radio: Radio, sparkles: Sparkles, pen: PenLine,
  zap: Zap, plug: Plug, bank: Landmark, layout: LayoutTemplate, funnel: Filter, activity: Activity, shield: Shield, key: KeyRound,
  settings: Settings, graduation: GraduationCap, building: Building2, badge: BadgeCheck,
};

const PREF_KEY = "occ-shell";
interface ShellPrefs { collapsed: boolean; favorites: string[]; closedGroups: string[] }
function readPrefs(): ShellPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREF_KEY) ?? "{}");
    return { collapsed: raw.collapsed === true, favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((x: unknown) => typeof x === "string").slice(0, 12) : [], closedGroups: Array.isArray(raw.closedGroups) ? raw.closedGroups : [] };
  } catch {
    return { collapsed: false, favorites: [], closedGroups: [] };
  }
}
const DEFAULT_PREFS: ShellPrefs = { collapsed: false, favorites: [], closedGroups: [] };
let cache: { raw: string | null; value: ShellPrefs } = { raw: null, value: DEFAULT_PREFS };
let memory: ShellPrefs | null = null;
const listeners = new Set<() => void>();
function getPrefsSnapshot(): ShellPrefs {
  if (memory) return memory;
  let raw: string | null = null;
  try { raw = localStorage.getItem(PREF_KEY); } catch { raw = null; }
  if (raw !== cache.raw) cache = { raw, value: raw ? readPrefs() : DEFAULT_PREFS };
  return cache.value;
}
const getServerPrefs = () => DEFAULT_PREFS;
function subscribePrefs(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === PREF_KEY) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}
function savePrefs(p: ShellPrefs) {
  try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); memory = null; } catch { memory = p; /* só nesta sessão */ }
  for (const l of listeners) l();
}

export interface AdminShellProps {
  children: ReactNode;
  permissions: AdminPermission[];
  roleLabel: string;
  adminName: string;
  environment: string;
  attentionCount: number;
  signOutAction: () => Promise<void>;
}

export function AdminShell(props: AdminShellProps) {
  return (
    <TourProvider>
      <Shell {...props} />
    </TourProvider>
  );
}

function Shell({ children, permissions, roleLabel, adminName, environment, attentionCount, signOutAction }: AdminShellProps) {
  const pathname = usePathname();
  const allowed = useCallback((p: AdminPermission) => permissions.includes(p), [permissions]);
  // Preferências do navegador lidas após a hidratação (servidor renderiza o padrão; sem divergência de HTML).
  const prefs = useSyncExternalStore(subscribePrefs, getPrefsSnapshot, getServerPrefs);
  const [drawerPath, setDrawerPath] = useState<string | null>(null);
  // Drawer fica aberto só na rota em que foi aberto: navegar fecha sem effect.
  const drawer = drawerPath === pathname;
  const setDrawer = (open: boolean) => setDrawerPath(open ? pathname : null);
  const [search, setSearch] = useState(false);
  const tour = useTour();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearch((s) => !s); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const update = (p: Partial<ShellPrefs>) => { savePrefs({ ...prefs, ...p }); };
  const current = currentAdminItem(pathname);
  const groups = ADMIN_NAV.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i.permission)) })).filter((g) => g.items.length);
  const favItems = prefs.favorites.map((h) => groups.flatMap((g) => g.items).find((i) => i.href === h)).filter(Boolean) as AdminNavItem[];

  const nav = (collapsed: boolean) => (
    <SidebarContent
      groups={groups} favorites={favItems} collapsed={collapsed} pathname={pathname} closedGroups={prefs.closedGroups}
      onToggleGroup={(id) => update({ closedGroups: prefs.closedGroups.includes(id) ? prefs.closedGroups.filter((x) => x !== id) : [...prefs.closedGroups, id] })}
    />
  );

  return (
    <div className="min-h-dvh bg-bg lg:flex">
      <a href="#occ-main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2">Pular para o conteúdo</a>
      <aside
        data-tour="sidebar"
        aria-label="Menu administrativo"
        className={cn("sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-bg-elevated transition-[width] duration-200 motion-reduce:transition-none lg:flex", prefs.collapsed ? "w-[72px]" : "w-[248px]")}
      >
        <div className={cn("flex h-14 items-center border-b border-border", prefs.collapsed ? "justify-center" : "justify-between px-4")}>
          <Link href="/super-admin" className="flex items-center gap-2 text-fg" aria-label="Owner Control Center — visão geral">
            <BrandMark className="size-7" />
            {prefs.collapsed ? null : <span className="text-sm font-semibold leading-tight">App Assessor<span className="block text-[11px] font-normal text-subtle">Control Center</span></span>}
          </Link>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto py-3">{nav(prefs.collapsed)}</div>
        <button
          type="button"
          onClick={() => update({ collapsed: !prefs.collapsed })}
          className="flex h-11 items-center justify-center gap-2 border-t border-border text-xs text-muted hover:text-fg"
          aria-label={prefs.collapsed ? "Expandir menu" : "Recolher menu"}
        >
          {prefs.collapsed ? <ChevronsRight className="size-4" /> : <><ChevronsLeft className="size-4" />Recolher</>}
        </button>
      </aside>

      <div className="min-w-0 flex-1">
        <header data-tour="header" className="sticky top-0 z-30 border-b border-border bg-bg/90 backdrop-blur">
          <div className="flex h-14 items-center gap-2 px-4 sm:px-6">
            <button type="button" className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg lg:hidden" onClick={() => setDrawer(true)} aria-label="Abrir menu" aria-expanded={drawer}>
              <Menu className="size-5" />
            </button>
            <nav aria-label="Trilha" className="hidden min-w-0 items-center gap-1.5 text-sm text-subtle sm:flex">
              <Link href="/super-admin" className="hover:text-fg">Control Center</Link>
              {current ? <><span aria-hidden>/</span><span>{current.group.label}</span><span aria-hidden>/</span><span className="truncate text-fg">{current.item.label}</span></> : null}
            </nav>
            <div className="ml-auto flex items-center gap-1">
              <button data-tour="search" type="button" onClick={() => setSearch(true)} className="flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg" aria-label="Buscar páginas administrativas (Ctrl+K)">
                <Search className="size-4" /><span className="hidden md:inline">Buscar</span><kbd className="hidden rounded border border-border px-1 text-[10px] md:inline">Ctrl K</kbd>
              </button>
              <Link data-tour="alerts" href="/super-admin#atencao" className="relative grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label={`Central de atenção: ${attentionCount} alerta(s) em aberto`}>
                <Shield className="size-4" />
                {attentionCount ? <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-warning px-1 text-[10px] font-semibold leading-4 text-bg">{attentionCount > 9 ? "9+" : attentionCount}</span> : null}
              </Link>
              <button data-tour="tour-button" type="button" onClick={() => tour.start(current?.item.href.split("?")[0] ?? "/super-admin")} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg" aria-label="Como utilizar esta tela? (tour guiado)" title="Como utilizar esta tela?">
                <CircleHelp className="size-4" />
              </button>
              <ThemeToggle />
              <ProfileMenu name={adminName} role={roleLabel} environment={environment} signOutAction={signOutAction} />
            </div>
          </div>
        </header>
        <main id="occ-main" data-tour="content" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
          {current ? (
            <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-[0.14em] text-subtle">{current.group.label}</p>
                <h1 className="mt-1 text-xl font-semibold tracking-tight text-fg sm:text-2xl">{current.item.label}</h1>
                <p className="mt-1 max-w-2xl text-sm text-muted">{current.item.description}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <FavoriteButton href={current.item.href} favorites={prefs.favorites} onChange={(favorites) => update({ favorites })} />
                <button type="button" onClick={() => tour.start(current.item.href.split("?")[0])} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg">
                  <CircleHelp className="size-4" />Como utilizar esta tela?
                </button>
              </div>
            </div>
          ) : null}
          {children}
        </main>
      </div>

      {drawer ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu administrativo">
          <button type="button" className="absolute inset-0 bg-black/50" aria-label="Fechar menu" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[min(86vw,300px)] flex-col border-r border-border bg-bg-elevated">
            <div className="flex h-14 items-center justify-between border-b border-border px-4">
              <span className="flex items-center gap-2 text-sm font-semibold"><BrandMark className="size-7" />Control Center</span>
              <button type="button" onClick={() => setDrawer(false)} className="grid size-9 place-items-center rounded-lg text-muted hover:text-fg" aria-label="Fechar menu"><X className="size-5" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto py-3">{nav(false)}</div>
          </div>
        </div>
      ) : null}
      {search ? <AdminSearch allowed={allowed} onClose={() => setSearch(false)} /> : null}
    </div>
  );
}

function SidebarContent({ groups, favorites, collapsed, pathname, closedGroups, onToggleGroup }: {
  groups: { id: string; label: string; items: AdminNavItem[] }[];
  favorites: AdminNavItem[];
  collapsed: boolean;
  pathname: string;
  closedGroups: string[];
  onToggleGroup: (id: string) => void;
}) {
  const active = currentAdminItem(pathname)?.item.href;
  const link = (i: AdminNavItem, key: string) => {
    const Icon = ICONS[i.icon] ?? LayoutDashboard;
    const isActive = active === i.href;
    return (
      <li key={key}>
        <Link
          href={i.href}
          aria-current={isActive ? "page" : undefined}
          title={collapsed ? i.label : undefined}
          className={cn(
            "relative flex items-center gap-3 rounded-lg text-sm transition-colors",
            collapsed ? "mx-auto size-10 justify-center" : "px-3 py-2",
            isActive ? "bg-gold-soft font-medium text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
          )}
        >
          {isActive && !collapsed ? <span aria-hidden className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-gold" /> : null}
          <Icon className="size-4 shrink-0" aria-hidden />
          {collapsed ? <span className="sr-only">{i.label}</span> : <span className="truncate">{i.label}</span>}
        </Link>
      </li>
    );
  };
  return (
    <nav aria-label="Categorias" className="space-y-4 px-2">
      {favorites.length ? (
        <div>
          {collapsed ? null : <p className="flex items-center gap-1.5 px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle"><Star className="size-3" aria-hidden />Favoritos</p>}
          <ul className="space-y-0.5">{favorites.map((i) => link(i, `fav-${i.href}`))}</ul>
        </div>
      ) : null}
      {groups.map((g) => {
        const closed = !collapsed && closedGroups.includes(g.id);
        return (
          <div key={g.id} data-tour={`group-${g.id}`}>
            {collapsed ? <div aria-hidden className="mx-3 mb-1 border-t border-border" /> : (
              <button type="button" onClick={() => onToggleGroup(g.id)} aria-expanded={!closed} className="flex w-full items-center justify-between px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-subtle hover:text-muted">
                {g.label}<ChevronDown className={cn("size-3.5 transition-transform motion-reduce:transition-none", closed && "-rotate-90")} aria-hidden />
              </button>
            )}
            {closed ? null : <ul className="space-y-0.5">{g.items.map((i) => link(i, i.href))}</ul>}
          </div>
        );
      })}
    </nav>
  );
}

function FavoriteButton({ href, favorites, onChange }: { href: string; favorites: string[]; onChange: (f: string[]) => void }) {
  const on = favorites.includes(href);
  return (
    <button
      type="button" aria-pressed={on}
      onClick={() => onChange(on ? favorites.filter((f) => f !== href) : [...favorites, href].slice(-12))}
      className="inline-flex h-9 items-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg"
    >
      <Star className={cn("size-4", on && "fill-current text-gold")} aria-hidden />{on ? "Favorito" : "Favoritar"}
    </button>
  );
}

function ProfileMenu({ name, role, environment, signOutAction }: { name: string; role: string; environment: string; signOutAction: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" className="flex h-9 items-center gap-2 rounded-lg px-2 text-sm text-muted hover:bg-surface-2 hover:text-fg">
        <span className="grid size-7 place-items-center rounded-full bg-gold-soft text-xs font-semibold text-gold" aria-hidden>{name.slice(0, 1).toUpperCase()}</span>
        <span className="hidden text-left leading-tight xl:block"><span className="block text-xs text-fg">{name}</span><span className="block text-[11px]">{role}</span></span>
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 top-11 z-40 w-64 overflow-hidden rounded-xl border border-border bg-bg-elevated shadow-card">
          <div className="border-b border-border px-4 py-3 text-sm">
            <p className="font-medium text-fg">{name}</p>
            <p className="text-xs text-muted">{role}</p>
            <p className="mt-2 inline-flex rounded-md bg-surface-2 px-2 py-0.5 text-[11px] text-muted">Ambiente: {environment}</p>
          </div>
          <Link role="menuitem" href="/app" className="flex items-center gap-2 px-4 py-2.5 text-sm text-muted hover:bg-surface-2 hover:text-fg"><ArrowLeftRight className="size-4" />Ir para o painel do assinante</Link>
          <Link role="menuitem" href="/app/configuracoes" className="flex items-center gap-2 px-4 py-2.5 text-sm text-muted hover:bg-surface-2 hover:text-fg"><KeyRound className="size-4" />Segurança da conta (2 fatores)</Link>
          <form action={signOutAction}>
            <button role="menuitem" type="submit" className="flex w-full items-center gap-2 border-t border-border px-4 py-2.5 text-left text-sm text-muted hover:bg-surface-2 hover:text-fg"><LogOut className="size-4" />Encerrar sessão</button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

const RECENT_KEY = "occ-recent";
function AdminSearch({ allowed, onClose }: { allowed: (p: AdminPermission) => boolean; onClose: () => void }) {
  const router = useRouter();
  const [term, setTerm] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
  const recent = useMemo(() => {
    try { return (JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]).filter((x) => typeof x === "string"); } catch { return []; }
  }, []);
  const hits = useMemo(() => {
    const found = searchAdminPages(term, allowed);
    if (term.trim()) return found;
    return [...recent.map((h) => found.find((f) => f.href === h)).filter(Boolean) as AdminNavItem[], ...found.filter((f) => !recent.includes(f.href))];
  }, [term, allowed, recent]);
  useEffect(() => { input.current?.focus(); }, []);
  const close = () => { onClose(); (opener.current as HTMLElement | null)?.focus?.(); };
  const go = (i?: AdminNavItem) => {
    if (!i) return;
    try { localStorage.setItem(RECENT_KEY, JSON.stringify([i.href, ...recent.filter((r) => r !== i.href)].slice(0, 5))); } catch { /* opcional */ }
    onClose();
    router.push(i.href);
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 px-4 pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label="Buscar no Control Center" className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-bg-elevated shadow-card">
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search className="size-4 text-subtle" aria-hidden />
          <input
            ref={input} role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={hits[active] ? `${listId}-${active}` : undefined} aria-label="Buscar telas, configurações e treinamentos"
            value={term} onChange={(e) => { setTerm(e.target.value); setActive(0); }} maxLength={60}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); close(); }
              else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(hits[active]); }
            }}
            placeholder="Ex.: cortesia, Pluggy, MRR, webhook, tour…"
            className="h-12 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
          />
          <kbd className="rounded border border-border px-1.5 text-[10px] text-subtle">Esc</kbd>
        </div>
        <ul id={listId} role="listbox" aria-label="Resultados" className="max-h-[50vh] overflow-y-auto p-2">
          {hits.map((h, i) => {
            const Icon = ICONS[h.icon] ?? LayoutDashboard;
            return (
              <li key={h.href} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => go(h)}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm", i === active ? "bg-surface-2 text-fg" : "text-muted")}>
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1"><span className="block truncate">{h.label}</span><span className="block truncate text-xs text-subtle">{h.description}</span></span>
              </li>
            );
          })}
        </ul>
        <p className="border-t border-border px-4 py-2 text-xs text-subtle" aria-live="polite">
          {hits.length ? "↑↓ navegar · Enter abrir · Esc fechar · Só telas administrativas (sem dados de clientes)" : "Nada encontrado. Tente outra palavra."}
        </p>
      </div>
    </div>
  );
}
