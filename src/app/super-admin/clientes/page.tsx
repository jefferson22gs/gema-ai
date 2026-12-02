import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { EmptyHint, STATUS_VIEW, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { CLIENT_FILTERS, listClientAccounts, type ClientFilter, type ClientSort } from "@/server/admin/clients";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";

export const metadata: Metadata = { title: "Clientes" };

const FILTER_LABEL: Record<ClientFilter, string> = {
  todos: "Todos", ativos: "Ativos", teste: "Em teste", inadimplentes: "Inadimplentes", cancelados: "Cancelados", suspensos: "Suspensos",
  cortesia: "Cortesia", sem_whatsapp: "Sem WhatsApp", inativos: "Inativos (30 dias)", recentes: "Cadastro recente",
};
const fmt = (d: Date | null) => (d ? new Date(d).toLocaleDateString("pt-BR") : "—");

async function ClientList({ filter, search, sort, page }: { filter: ClientFilter; search: string; sort: ClientSort; page: number }) {
  const s = await requireAdminPermission("clients.read");
  await auditAdminView(s.userId, `clientes:${filter}`);
  const res = await listClientAccounts(db, { filter, search, sort, page });
  const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
  const qs = (p: Record<string, string | number>) => `/super-admin/clientes?${new URLSearchParams({ filtro: filter, q: search, ordem: sort, pagina: String(page), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) })}`;
  return (
    <>
      <p className="mb-3 text-xs text-subtle" aria-live="polite">{res.total} conta(s) encontrada(s). Cliente = pessoa com login; o detalhe mostra os workspaces de cada um.</p>
      {res.rows.length ? (
        <div data-tour="clients-table" className="overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-border text-left text-xs text-subtle">
                {["Cliente", "Situação", "Cadastro", "Teste/cortesia até", "Workspaces", "Última atividade", "IA (30d)", "WhatsApp"].map((h) => <th key={h} className="px-4 py-3 font-medium">{h}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-border">
                {res.rows.map((r) => {
                  const [state, label] = STATUS_VIEW[r.status] ?? ["unknown", r.status];
                  return (
                    <tr key={r.userId} className="hover:bg-surface-2">
                      <td className="px-4 py-3"><Link href={`/super-admin/clientes/${r.userId}`} className="font-medium text-fg hover:underline">{r.name}</Link><span className="block text-xs text-subtle">{r.emailMasked}{r.phoneMasked ? ` · ${r.phoneMasked}` : ""}</span></td>
                      <td className="px-4 py-3"><StateBadge state={state} label={label} /></td>
                      <td className="px-4 py-3 text-muted">{fmt(r.createdAt)}</td>
                      <td className="px-4 py-3 text-muted">{r.compUntil ? `cortesia ${fmt(r.compUntil)}` : fmt(r.trialEndsAt)}</td>
                      <td className="px-4 py-3 tabular-nums text-muted">{r.workspaces}</td>
                      <td className="px-4 py-3 text-muted">{fmt(r.lastActivityAt)}</td>
                      <td className="px-4 py-3 tabular-nums text-muted">{r.aiCalls30d}</td>
                      <td className="px-4 py-3 text-muted">{r.whatsappLinked ? "Vinculado" : "Não"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-border md:hidden">
            {res.rows.map((r) => {
              const [state, label] = STATUS_VIEW[r.status] ?? ["unknown", r.status];
              return (
                <li key={r.userId}>
                  <Link href={`/super-admin/clientes/${r.userId}`} className="block p-4 hover:bg-surface-2">
                    <span className="flex items-center justify-between gap-2"><span className="font-medium text-fg">{r.name}</span><StateBadge state={state} label={label} /></span>
                    <span className="mt-1 block text-xs text-subtle">{r.emailMasked} · desde {fmt(r.createdAt)} · {r.whatsappLinked ? "WhatsApp vinculado" : "sem WhatsApp"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ) : <EmptyHint title="Nenhum cliente neste filtro">Troque o filtro ou limpe a busca.</EmptyHint>}
      {pages > 1 ? (
        <nav aria-label="Paginação" className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <Link href={qs({ pagina: page - 1 })} className="rounded-lg border border-border px-3 py-1.5 text-muted hover:text-fg">← Anterior</Link> : <span />}
          <span className="text-subtle">Página {page} de {pages}</span>
          {page < pages ? <Link href={qs({ pagina: page + 1 })} className="rounded-lg border border-border px-3 py-1.5 text-muted hover:text-fg">Próxima →</Link> : <span />}
        </nav>
      ) : null}
    </>
  );
}

export default async function Clientes({ searchParams }: PageProps<"/super-admin/clientes">) {
  const sp = await searchParams;
  const filter = (CLIENT_FILTERS as readonly string[]).includes(String(sp.filtro)) ? (sp.filtro as ClientFilter) : "todos";
  const search = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const sort = (["recentes", "antigos", "nome"].includes(String(sp.ordem)) ? sp.ordem : "recentes") as ClientSort;
  const page = Math.max(1, Number(sp.pagina) || 1);
  return (
    <div className="space-y-4">
      <form method="get" className="flex flex-col gap-2 sm:flex-row" role="search" data-tour="clients-search">
        <input type="hidden" name="filtro" value={filter} />
        <label htmlFor="cq" className="sr-only">Buscar por nome ou e-mail</label>
        <input id="cq" name="q" defaultValue={search} placeholder="Buscar por nome ou e-mail" maxLength={80} className="h-10 flex-1 rounded-lg border border-border bg-surface px-3 text-sm" />
        <label htmlFor="cs" className="sr-only">Ordenar</label>
        <select id="cs" name="ordem" defaultValue={sort} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">
          <option value="recentes">Mais recentes</option><option value="antigos">Mais antigos</option><option value="nome">Nome (A–Z)</option>
        </select>
        <button type="submit" className="h-10 rounded-lg bg-gold px-4 text-sm font-medium text-on-gold">Buscar</button>
        <a data-tour="clients-export" href={`/super-admin/clientes/exportar?filtro=${filter}&q=${encodeURIComponent(search)}`} className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg"><Download className="size-4" />CSV</a>
      </form>
      <nav aria-label="Filtros" data-tour="clients-filters" className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1">
        {CLIENT_FILTERS.map((f) => (
          <Link key={f} href={`/super-admin/clientes?filtro=${f}&q=${encodeURIComponent(search)}&ordem=${sort}`} aria-current={filter === f ? "page" : undefined}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm ${filter === f ? "bg-gold-soft font-medium text-fg" : "text-muted hover:text-fg"}`}>{FILTER_LABEL[f]}</Link>
        ))}
      </nav>
      <Suspense key={`${filter}|${search}|${sort}|${page}`} fallback={<Skeleton className="h-96" />}>
        <ClientList filter={filter} search={search} sort={sort} page={page} />
      </Suspense>
    </div>
  );
}
