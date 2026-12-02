import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ClientActionButton } from "@/components/admin/client-action-form";
import { EmptyHint, Kpi, Section, STATUS_VIEW, StateBadge, TabNav } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { getClientProfile } from "@/server/admin/clients";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { DomainError } from "@/server/context";
import { requireAdminPermission } from "@/server/session";

export const metadata: Metadata = { title: "Cliente", robots: { index: false } };

const TABS: [string, string][] = [["visao", "Visão geral"], ["assinatura", "Assinatura"], ["workspaces", "Workspaces"], ["uso", "Utilização"], ["integracoes", "Integrações"], ["suporte", "Suporte"], ["auditoria", "Auditoria"]];
const fmt = (d: Date | null | string) => (d ? new Date(d).toLocaleDateString("pt-BR") : "—");
const KIND: Record<string, string> = { personal: "Pessoal", family: "Família", professional: "Profissional", business: "Empresa" };

async function Profile({ id, tab }: { id: string; tab: string }) {
  const s = await requireAdminPermission("clients.read");
  await auditAdminView(s.userId, `cliente:${id}:${tab}`);
  const p = await getClientProfile(db, id).catch((e) => { if (e instanceof DomainError && e.code === "not_found") notFound(); throw e; });
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "clients.manage");
  const [state, label] = STATUS_VIEW[p.status] ?? ["unknown", p.status];
  const sub = p.subscription;
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="flex items-center gap-2 text-lg font-semibold text-fg">{p.name}<StateBadge state={state} label={label} /></p>
          <p className="mt-0.5 text-sm text-muted">{p.emailMasked}{p.phoneMasked ? ` · ${p.phoneMasked}` : ""} · cliente desde {fmt(p.createdAt)}</p>
          {p.suspendedReason ? <p className="mt-1 text-sm text-danger">Suspensa: {p.suspendedReason}</p> : null}
        </div>
        {canManage ? (
          <div className="flex flex-wrap gap-2" aria-label="Ações administrativas">
            <ClientActionButton action="extend_trial" userId={p.userId} disabled={sub?.status !== "trialing"} />
            <ClientActionButton action="grant_comp" userId={p.userId} disabled={!sub} />
            <ClientActionButton action="revoke_comp" userId={p.userId} disabled={!sub?.compUntil} />
            {p.status === "suspenso" ? <ClientActionButton action="reactivate" userId={p.userId} /> : <ClientActionButton action="suspend" userId={p.userId} disabled={p.userId === s.userId} />}
            <ClientActionButton action="revoke_sessions" userId={p.userId} disabled={p.userId === s.userId} />
          </div>
        ) : <p className="text-xs text-subtle">Seu perfil só consulta esta conta.</p>}
      </div>

      <TabNav tabs={TABS} current={tab} base={`/super-admin/clientes/${id}`} />

      {tab === "visao" ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Situação" value={label} help="Calculada a partir da assinatura do workspace pessoal, cortesia e suspensão." />
          <Kpi label="Workspaces" value={p.workspaces.length} help="Espaços em que a pessoa é membro (pessoal, família, empresa)." />
          <Kpi label="IA (30 dias)" value={p.usage.aiCalls30d} hint={`US$ ${p.usage.aiCostUsd30d.toFixed(4)}`} help="Chamadas ao assistente feitas por este usuário." />
          <Kpi label="WhatsApp (30 dias)" value={p.usage.whatsappMessages30d} help="Quantidade de mensagens (sem conteúdo)." />
        </div>
      ) : null}

      {tab === "assinatura" ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <Section title="Assinatura">
            {sub ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-subtle">Plano</dt><dd>{sub.planId}</dd>
                <dt className="text-subtle">Status</dt><dd>{sub.status}</dd>
                <dt className="text-subtle">Teste até</dt><dd>{fmt(sub.trialEndsAt)}</dd>
                <dt className="text-subtle">Renovação</dt><dd>{fmt(sub.currentPeriodEnd)}</dd>
                <dt className="text-subtle">Cortesia até</dt><dd>{fmt(sub.compUntil)}{sub.compReason ? ` — ${sub.compReason}` : ""}</dd>
              </dl>
            ) : <EmptyHint title="Sem assinatura">Esta conta não tem workspace pessoal com assinatura.</EmptyHint>}
          </Section>
          <Section title="Pagamentos da assinatura">
            {p.payments.length ? (
              <ul className="divide-y divide-border text-sm">{p.payments.map((x, i) => <li key={i} className="flex justify-between py-2"><span>{fmt(x.dueDate)} · {x.status}</span><span className="tabular-nums">{formatCents(x.amountCents)}</span></li>)}</ul>
            ) : <EmptyHint title="Nenhum pagamento">Pagamentos aparecem quando o checkout Asaas estiver ativo.</EmptyHint>}
          </Section>
        </div>
      ) : null}

      {tab === "workspaces" ? (
        <Section title="Workspaces">
          <ul className="divide-y divide-border text-sm">{p.workspaces.map((w) => <li key={w.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{w.name} <span className="text-subtle">· {KIND[w.kind] ?? w.kind}</span></span><span className="text-muted">papel {w.role} · {w.members} membro(s)</span></li>)}</ul>
        </Section>
      ) : null}

      {tab === "uso" ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <Kpi label="Chamadas de IA (30d)" value={p.usage.aiCalls30d} help="Do ai_usage, sem conteúdo." />
          <Kpi label="Custo de IA (30d)" value={`US$ ${p.usage.aiCostUsd30d.toFixed(4)}`} help="Custo estimado pelo preço do modelo." />
          <Kpi label="Mensagens WhatsApp (30d)" value={p.usage.whatsappMessages30d} help="Só a contagem." />
          <Kpi label="Armazenamento" value={`${p.usage.storageMb.toLocaleString("pt-BR")} MB`} help="Documentos nos workspaces da pessoa." />
          <Kpi label="Conexões bancárias" value={p.usage.bankConnections} help="Open Finance não revogado." />
          <Kpi label="Automações" value={p.usage.automations} help="Regras nos workspaces da pessoa." />
        </div>
      ) : null}

      {tab === "integracoes" ? (
        <Section title="Integrações" description="Somente a situação; nenhum token, extrato ou mensagem é exibido.">
          {p.integrations.length ? <ul className="divide-y divide-border text-sm">{p.integrations.map((x, i) => <li key={i} className="flex justify-between py-2"><span>{x.provider}</span><span className="text-muted">{x.status}</span></li>)}</ul>
            : <EmptyHint title="Nenhuma integração">Sem WhatsApp vinculado nem banco conectado.</EmptyHint>}
        </Section>
      ) : null}

      {tab === "suporte" ? (
        <Section title="Chamados" action={<Link href="/super-admin/suporte" className="text-xs text-gold hover:underline">Central de suporte →</Link>}>
          {p.supportCases.length ? <ul className="divide-y divide-border text-sm">{p.supportCases.map((c) => <li key={c.id} className="flex flex-wrap justify-between gap-2 py-2"><Link href={`/super-admin/suporte?caso=${c.id}`} className="hover:underline">{c.subject}</Link><span className="text-muted">{c.status} · {c.priority} · {fmt(c.createdAt)}</span></li>)}</ul>
            : <EmptyHint title="Nenhum chamado">Chamados abertos pelo cliente aparecem aqui.</EmptyHint>}
        </Section>
      ) : null}

      {tab === "auditoria" ? (
        <Section title="Ações administrativas nesta conta" description="Imutável: não pode ser alterada nem apagada.">
          {p.adminAudit.length ? <ul className="divide-y divide-border text-sm">{p.adminAudit.map((a, i) => <li key={i} className="py-2"><span className="font-medium">{a.action.replace("admin.client.", "")}</span> <span className="text-subtle">· {new Date(a.createdAt).toLocaleString("pt-BR")}</span>{a.reason ? <span className="block text-xs text-muted">{a.reason}</span> : null}</li>)}</ul>
            : <EmptyHint title="Nenhuma ação">Nenhuma ação administrativa foi feita nesta conta.</EmptyHint>}
        </Section>
      ) : null}
    </div>
  );
}

export default async function ClientePage({ params, searchParams }: PageProps<"/super-admin/clientes/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.aba) ? String(sp.aba) : "visao";
  return (
    <>
      <Link href="/super-admin/clientes" className="mb-4 inline-block text-sm text-muted hover:text-fg">← Voltar para clientes</Link>
      <Suspense key={tab} fallback={<Skeleton className="h-96" />}><Profile id={id} tab={tab} /></Suspense>
    </>
  );
}
