import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { EmptyHint, Kpi, Section, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { CASE_PRIORITY, CASE_STATUS, getCase, listCases, quickReplies } from "@/server/admin/operations";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { caseAction, quickReplyAction } from "../occ-actions";

export const metadata: Metadata = { title: "Central de suporte" };
const STATUS: Record<string, string> = { new: "Novo", open: "Aberto", in_progress: "Em atendimento", waiting_customer: "Aguardando cliente", waiting_tech: "Aguardando equipe técnica", resolved: "Resolvido", closed: "Encerrado" };
const PRIO: Record<string, string> = { low: "Baixa", normal: "Normal", high: "Alta", urgent: "Urgente" };
const fmt = (d: Date | null) => (d ? new Date(d).toLocaleString("pt-BR") : "—");

async function Support({ status, priority, caseId }: { status: string; priority: string; caseId: string | null }) {
  const s = await requireAdminPermission("support.read");
  await auditAdminView(s.userId, `suporte${caseId ? `:${caseId}` : ""}`);
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "support.manage");
  const [{ rows, kpis }, replies, detail] = await Promise.all([listCases(db, { status, priority }), quickReplies(db), caseId ? getCase(db, caseId).catch(() => null) : Promise.resolve(null)]);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Em aberto" value={kpis.open} help="Chamados não resolvidos nem encerrados." />
        <Kpi label="Urgentes" value={kpis.urgent} tone={kpis.urgent ? "danger" : undefined} help="Prioridade urgente em aberto." />
        <Kpi label="Prazo vencido" value={kpis.overdue} tone={kpis.overdue ? "warning" : undefined} help="Prazo definido já passou." />
        <Kpi label="Resolvidos (7 dias)" value={kpis.resolved7d} help="Marcados como resolvidos na última semana." />
      </div>

      <form method="get" data-tour="support-filters" className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="st">Status</label>
        <select id="st" name="status" defaultValue={status} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"><option value="">Todos os status</option>{CASE_STATUS.map((x) => <option key={x} value={x}>{STATUS[x]}</option>)}</select>
        <label className="sr-only" htmlFor="pr">Prioridade</label>
        <select id="pr" name="prioridade" defaultValue={priority} className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"><option value="">Todas as prioridades</option>{CASE_PRIORITY.map((x) => <option key={x} value={x}>{PRIO[x]}</option>)}</select>
        <button type="submit" className="h-10 rounded-lg border border-border px-4 text-sm">Filtrar</button>
      </form>

      <div className="grid gap-6 xl:grid-cols-[1fr_1.1fr]">
        <Section tour="support-list" title="Chamados">
          {rows.length ? (
            <ul className="divide-y divide-border text-sm">
              {rows.map((c) => (
                <li key={c.id}>
                  <Link href={`/super-admin/suporte?caso=${c.id}&status=${status}&prioridade=${priority}`} aria-current={caseId === c.id ? "true" : undefined} className={`block rounded-lg px-2 py-2.5 hover:bg-surface-2 ${caseId === c.id ? "bg-surface-2" : ""}`}>
                    <span className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{c.subject}</span><StateBadge state={c.priority === "urgent" ? "down" : c.priority === "high" ? "degraded" : "unknown"} label={PRIO[c.priority]} /></span>
                    <span className="mt-0.5 block text-xs text-subtle">{STATUS[c.status] ?? c.status} · {c.opener} · {fmt(c.created_at)}{c.assignee ? ` · com ${c.assignee}` : ""}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : <EmptyHint title="Nenhum chamado">Chamados abertos pelos clientes em Ajuda aparecem aqui.</EmptyHint>}
        </Section>

        {detail ? (
          <Section title={detail.subject} description={`Aberto em ${fmt(detail.created_at)} · ${detail.access_until && new Date(detail.access_until) > new Date() ? `cliente autorizou acesso aos dados até ${fmt(detail.access_until)}` : "sem autorização de acesso aos dados"}`}>
            <p className="whitespace-pre-wrap rounded-lg bg-surface-2 p-3 text-sm text-muted">{detail.body}</p>
            <h3 className="mt-5 text-xs font-semibold text-muted">Notas internas</h3>
            <ul className="mt-2 space-y-2 text-sm">{detail.notes.length ? detail.notes.map((n, i) => <li key={i} className="rounded-lg border border-border p-2"><span className="text-xs text-subtle">{n.author ?? "Equipe"} · {fmt(n.created_at)}</span><p className="whitespace-pre-wrap">{n.body}</p></li>) : <li className="text-subtle">Nenhuma nota.</li>}</ul>
            {canManage ? (
              <div className="mt-5">
                <ActionForm action={caseAction} submit="Atualizar chamado" resetOnOk>
                  <input type="hidden" name="id" value={detail.id} />
                  <div className="grid gap-3 sm:grid-cols-3">
                    <F label="Status"><select name="status" defaultValue={detail.status} className={inputCls}>{CASE_STATUS.map((x) => <option key={x} value={x}>{STATUS[x]}</option>)}</select></F>
                    <F label="Prioridade"><select name="priority" defaultValue={detail.priority} className={inputCls}>{CASE_PRIORITY.map((x) => <option key={x} value={x}>{PRIO[x]}</option>)}</select></F>
                    <F label="Prazo"><input type="date" name="due" defaultValue={detail.due_at ? new Date(detail.due_at).toISOString().slice(0, 10) : ""} className={inputCls} /></F>
                  </div>
                  <F label="Categoria"><input name="category" defaultValue={detail.category ?? ""} maxLength={40} className={inputCls} placeholder="ex.: cobrança, WhatsApp, acesso" /></F>
                  <F label="Nota interna (não é enviada ao cliente)"><textarea name="note" rows={3} maxLength={4000} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" /></F>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="assign" value="1" /> Assumir este chamado</label>
                </ActionForm>
                {replies.length ? <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">Respostas rápidas ({replies.length})</summary><ul className="mt-2 space-y-2">{replies.map((r) => <li key={r.id} className="rounded-lg bg-surface-2 p-2"><strong>{r.title}</strong><p className="whitespace-pre-wrap text-muted">{r.body}</p></li>)}</ul></details> : null}
              </div>
            ) : null}
            <p className="mt-4 text-xs text-subtle">Acesso a dados da conta só com autorização do titular, por tempo limitado e com justificativa (Central de Conversas). Nunca há acesso irrestrito.</p>
          </Section>
        ) : <Section title="Detalhe"><EmptyHint title="Selecione um chamado">Clique em um chamado para ver o histórico e atualizar.</EmptyHint></Section>}
      </div>

      {canManage ? (
        <Section tour="support-replies" title="Nova resposta rápida">
          <ActionForm action={quickReplyAction} submit="Salvar resposta" resetOnOk>
            <F label="Título"><input name="title" required maxLength={60} className={inputCls} /></F>
            <F label="Texto"><textarea name="body" required rows={3} maxLength={2000} className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm" /></F>
          </ActionForm>
        </Section>
      ) : null}
    </div>
  );
}

export default async function Suporte({ searchParams }: PageProps<"/super-admin/suporte">) {
  const sp = await searchParams;
  const status = CASE_STATUS.includes(sp.status as never) ? String(sp.status) : "";
  const priority = CASE_PRIORITY.includes(sp.prioridade as never) ? String(sp.prioridade) : "";
  const caseId = typeof sp.caso === "string" && /^[0-9a-f-]{36}$/.test(sp.caso) ? sp.caso : null;
  return <Suspense key={`${status}|${priority}|${caseId}`} fallback={<Skeleton className="h-96" />}><Support status={status} priority={priority} caseId={caseId} /></Suspense>;
}
