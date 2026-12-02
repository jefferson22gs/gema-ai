import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { EmptyHint, NoData, Section, StateBadge, TabNav } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { affiliatesView, campaigns, convertReferrals, funnel } from "@/server/admin/growth";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { affiliateAction, campaignAction, payoutAction } from "../occ-actions";

export const metadata: Metadata = { title: "Crescimento" };
const TABS: [string, string][] = [["funil", "Funil"], ["campanhas", "Campanhas"], ["afiliados", "Afiliados e indicações"]];

async function Growth({ tab }: { tab: string }) {
  const s = await requireAdminPermission("content.read");
  await auditAdminView(s.userId, `crescimento:${tab}`);
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "content.manage");
  const canPay = hasAdminPermission(s.adminRole ?? "", "active", "billing.manage");
  if (tab === "campanhas") {
    const rows = await campaigns(db);
    return (
      <div className="space-y-6">
        <Section title="Campanhas" description="Leads = cadastros com a mesma UTM; conversões = desses, os que pagaram. CAC = investimento ÷ conversões.">
          {rows.length ? (
            <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
              <thead><tr className="text-left text-xs text-subtle">{["Campanha", "Canal", "UTM", "Investimento", "Leads", "Conversões", "CAC", "Status"].map((h) => <th key={h} className="pb-2 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-border">{rows.map((c) => (
                <tr key={c.id}><td className="py-2 font-medium">{c.name}</td><td>{c.channel}</td><td className="text-xs text-muted">{[c.utm_source, c.utm_campaign].filter(Boolean).join(" / ") || "—"}</td>
                  <td className="tabular-nums">{formatCents(Number(c.investment_cents))}</td><td className="tabular-nums">{c.leads}</td><td className="tabular-nums">{c.conversions}</td>
                  <td className="tabular-nums">{c.conversions ? formatCents(Math.round(Number(c.investment_cents) / c.conversions)) : <NoData />}</td><td>{c.status}</td></tr>
              ))}</tbody></table></div>
          ) : <EmptyHint title="Nenhuma campanha">Cadastre a campanha e use os links com UTM nos anúncios.</EmptyHint>}
        </Section>
        {canManage ? (
          <Section title="Nova campanha">
            <ActionForm action={campaignAction} submit="Criar campanha" resetOnOk>
              <div className="grid gap-3 sm:grid-cols-3">
                <F label="Nome"><input name="name" required maxLength={80} className={inputCls} /></F>
                <F label="Canal"><input name="channel" maxLength={40} placeholder="Instagram, Google, parceiro…" className={inputCls} /></F>
                <F label="Investimento (R$)"><input name="investment" inputMode="decimal" placeholder="0,00" className={inputCls} /></F>
                <F label="utm_source"><input name="utm_source" maxLength={60} placeholder="instagram" className={inputCls} /></F>
                <F label="utm_medium"><input name="utm_medium" maxLength={60} placeholder="cpc" className={inputCls} /></F>
                <F label="utm_campaign"><input name="utm_campaign" maxLength={80} placeholder="lancamento-dez" className={inputCls} /></F>
              </div>
              <input type="hidden" name="status" value="active" />
              <p className="text-xs text-subtle">Link do anúncio: https://appassessor.com.br/?utm_source=…&utm_medium=…&utm_campaign=…</p>
            </ActionForm>
          </Section>
        ) : null}
      </div>
    );
  }
  if (tab === "afiliados") {
    await db.asService((q) => convertReferrals(q));
    const v = await affiliatesView(db);
    return (
      <div className="space-y-6">
        <Section title="Afiliados" description="Cada afiliado tem um link ?ref=CÓDIGO. Autoindicação (mesmo e-mail) é barrada.">
          {v.affiliates.length ? (
            <ul className="divide-y divide-border text-sm">{v.affiliates.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span><span className="font-medium">{a.name}</span> <code className="rounded bg-surface-2 px-1.5 text-xs">{a.code}</code> <span className="text-subtle">· {a.commission_pct}%</span></span>
                <span className="flex items-center gap-3 text-xs text-muted"><span>{a.referrals} indicação(ões) · {a.converted} convertida(s)</span>{Number(a.pending_cents) ? <span>{formatCents(Number(a.pending_cents))} a aprovar</span> : null}<StateBadge state={a.status === "active" ? "ok" : "unknown"} label={a.status} /></span>
              </li>
            ))}</ul>
          ) : <EmptyHint title="Nenhum afiliado">Cadastre parceiros para acompanhar indicações.</EmptyHint>}
        </Section>
        <Section title="Comissões aguardando aprovação" description="Nenhuma comissão é paga automaticamente. Aprovar só registra a autorização para pagamento manual.">
          {v.pending.length ? (
            <ul className="divide-y divide-border text-sm">{v.pending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span>{p.affiliate} · {formatCents(Number(p.commission_cents))} · {new Date(p.created_at).toLocaleDateString("pt-BR")}</span>
                {canPay ? (
                  <span className="flex gap-2">
                    {(["approve", "reject"] as const).map((d) => (
                      <ActionForm key={d} action={payoutAction} submit={d === "approve" ? "Aprovar" : "Recusar"} confirm="" className="flex items-end gap-2">
                        <input type="hidden" name="id" value={p.id} /><input type="hidden" name="decision" value={d} />
                      </ActionForm>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}</ul>
          ) : <EmptyHint title="Nada a aprovar">Comissões aparecem quando um indicado paga a primeira assinatura.</EmptyHint>}
        </Section>
        {canManage ? (
          <Section title="Novo afiliado">
            <ActionForm action={affiliateAction} submit="Cadastrar afiliado" resetOnOk>
              <div className="grid gap-3 sm:grid-cols-2">
                <F label="Nome"><input name="name" required maxLength={80} className={inputCls} /></F>
                <F label="E-mail (para barrar autoindicação)"><input name="email" type="email" className={inputCls} /></F>
                <F label="Código do link"><input name="code" required pattern="[A-Za-z0-9_-]{3,32}" className={inputCls} placeholder="PARCEIRO10" /></F>
                <F label="Comissão sobre o 1º pagamento (%)"><input name="pct" required inputMode="decimal" defaultValue="20" className={inputCls} /></F>
              </div>
            </ActionForm>
          </Section>
        ) : null}
      </div>
    );
  }
  const steps = await funnel(db);
  const max = Math.max(1, ...steps.map((x) => x.n ?? 0));
  return (
    <Section tour="growth-funnel" title="Funil (30 dias)" description="Visitas, cliques e demonstrações são contados de forma anônima no servidor (sem cookies de rastreamento). Etapas sem medição aparecem como “sem dados”.">
      <ol className="space-y-3">
        {steps.map((x) => (
          <li key={x.step} className="grid grid-cols-[150px_1fr_auto] items-center gap-3 text-sm">
            <span className="text-muted">{x.step}</span>
            <span className="h-3 overflow-hidden rounded-full bg-surface-2" aria-hidden><span className="block h-full rounded-full bg-gold" style={{ width: `${((x.n ?? 0) / max) * 100}%` }} /></span>
            <span className="tabular-nums">{x.n === null ? <NoData /> : x.n.toLocaleString("pt-BR")}</span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

export default async function Crescimento({ searchParams }: PageProps<"/super-admin/crescimento">) {
  const sp = await searchParams;
  const tab = TABS.some(([k]) => k === sp.aba) ? String(sp.aba) : "funil";
  return (
    <>
      <TabNav tour="growth-tabs" tabs={TABS} current={tab} base="/super-admin/crescimento" />
      <Suspense key={tab} fallback={<Skeleton className="h-96" />}><Growth tab={tab} /></Suspense>
    </>
  );
}
