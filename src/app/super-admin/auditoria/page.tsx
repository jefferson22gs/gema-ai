import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AdminTable } from "@/components/admin/table";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";

export const metadata: Metadata = { title: "Auditoria e segurança" };

/** Categorias pelo prefixo da ação (só metadados; `metadata` bruto nunca é exibido). */
const CATEGORIES: Record<string, [string, string]> = {
  todas: ["Todas", "%"], admin: ["Ações administrativas", "admin.%"], clientes: ["Clientes (admin)", "admin.client.%"],
  precos: ["Preço e planos", "admin.plan%"], equipe: ["Equipe e permissões", "admin.team%"], site: ["Landing page", "admin.site%"],
  ia: ["IA e prompts", "%ai%"], whatsapp: ["WhatsApp", "whatsapp.%"], seguranca: ["Segurança e LGPD", "%security%"], conta: ["Contas", "account.%"],
};
const ACTORS = ["", "admin", "user", "system", "ai", "support", "webhook"];
const DAYS = [1, 7, 30, 90];

async function Audit({ cat, actor, days, page }: { cat: string; actor: string; days: number; page: number }) {
  const s = await requireAdminPermission("audit.read");
  await auditAdminView(s.userId, `auditoria:${cat}`);
  const pageSize = 50;
  const rows = await db.asService((q) => q.query<{ id: number; workspace_id: string | null; actor_type: string; actor_id: string | null; action: string; resource_type: string | null; created_at: Date; reason: string | null }>(
    `select id, workspace_id, actor_type, actor_id, action, resource_type, created_at, left(metadata ->> 'reason', 160) as reason from audit_logs
     where action like $1 and ($2 = '' or actor_type = $2) and created_at > now() - make_interval(days => $3)
     order by created_at desc limit $4 offset $5`,
    [CATEGORIES[cat][1], actor, days, pageSize + 1, (page - 1) * pageSize],
  ));
  const more = rows.length > pageSize;
  const qs = (p: Record<string, string | number>) => `/super-admin/auditoria?${new URLSearchParams({ cat, ator: actor, dias: String(days), pagina: String(page), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) })}`;
  return (
    <>
      <AdminTable tour="audit-table"
        headers={["Quando", "Ator", "Ação", "Recurso", "Motivo", "Workspace"]}
        rows={rows.slice(0, pageSize).map((r) => [new Date(r.created_at).toLocaleString("pt-BR"), r.actor_type, r.action, r.resource_type ?? "—", r.reason ?? "—", r.workspace_id?.slice(0, 8) ?? "—"])}
        empty="Nenhum registro com estes filtros."
      />
      <nav aria-label="Paginação" className="mt-4 flex justify-between text-sm">
        {page > 1 ? <Link href={qs({ pagina: page - 1 })} className="rounded-lg border border-border px-3 py-1.5 text-muted">← Mais recentes</Link> : <span />}
        {more ? <Link href={qs({ pagina: page + 1 })} className="rounded-lg border border-border px-3 py-1.5 text-muted">Mais antigos →</Link> : <span />}
      </nav>
    </>
  );
}

export default async function Auditoria({ searchParams }: PageProps<"/super-admin/auditoria">) {
  const sp = await searchParams;
  const cat = String(sp.cat ?? "") in CATEGORIES ? String(sp.cat) : "todas";
  const actor = ACTORS.includes(String(sp.ator ?? "")) ? String(sp.ator ?? "") : "";
  const days = DAYS.includes(Number(sp.dias)) ? Number(sp.dias) : 30;
  const page = Math.max(1, Number(sp.pagina) || 1);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Registros imutáveis: nem o Owner consegue alterar ou apagar (bloqueio no banco). Conteúdo privado de clientes nunca aparece aqui.</p>
      <form method="get" data-tour="audit-filters" className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="ac">Categoria</label>
        <select id="ac" name="cat" defaultValue={cat} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">{Object.entries(CATEGORIES).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <label className="sr-only" htmlFor="aa">Ator</label>
        <select id="aa" name="ator" defaultValue={actor} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">{ACTORS.map((a) => <option key={a} value={a}>{a || "Todos os atores"}</option>)}</select>
        <label className="sr-only" htmlFor="ad">Período</label>
        <select id="ad" name="dias" defaultValue={days} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm">{DAYS.map((d) => <option key={d} value={d}>Últimos {d} dia(s)</option>)}</select>
        <button type="submit" className="h-10 rounded-lg border border-border px-4 text-sm">Filtrar</button>
      </form>
      <Suspense key={`${cat}|${actor}|${days}|${page}`} fallback={<Skeleton className="h-96" />}><Audit cat={cat} actor={actor} days={days} page={page} /></Suspense>
    </div>
  );
}
