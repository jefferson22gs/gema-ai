import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { AdminTable } from "@/components/admin/table";
import { EmptyHint, Section, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { ADMIN_ACTIONS, ADMIN_TRIGGERS, listRules } from "@/server/admin/automations";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView, automationStats } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { adminRuleAction } from "../occ-actions";

export const metadata: Metadata = { title: "Automações" };

function RuleForm({ rule }: { rule?: { id: string; name: string; trigger: string; conditions: { field: string; op: string; value: number }[]; actions: string[]; enabled: boolean } }) {
  const c = rule?.conditions[0];
  return (
    <ActionForm action={adminRuleAction} submit={rule ? "Salvar alterações" : "Criar automação"} resetOnOk={!rule}>
      {rule ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <F label="Nome"><input name="name" required minLength={3} maxLength={80} defaultValue={rule?.name} className={inputCls} /></F>
        <F label="Gatilho (quando)"><select name="trigger" defaultValue={rule?.trigger ?? "trial.ending"} className={inputCls}>{Object.entries(ADMIN_TRIGGERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></F>
      </div>
      <fieldset className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-3">
        <legend className="px-1 text-xs text-muted">Condição (opcional)</legend>
        <F label="Medida"><select name="condField" defaultValue={c?.field ?? "count"} className={inputCls}><option value="count">Quantidade de ocorrências</option><option value="usd">Custo em US$ (IA)</option></select></F>
        <F label="Regra"><select name="condOp" defaultValue={c?.op ?? "gte"} className={inputCls}><option value="gte">maior ou igual a</option><option value="lte">menor ou igual a</option></select></F>
        <F label="Valor"><input name="condValue" inputMode="decimal" defaultValue={c?.value ?? ""} className={inputCls} /></F>
      </fieldset>
      <fieldset className="space-y-1 rounded-lg border border-border p-3">
        <legend className="px-1 text-xs text-muted">Ações (então)</legend>
        {Object.entries(ADMIN_ACTIONS).map(([k, l]) => <label key={k} className="flex items-center gap-2 text-sm"><input type="checkbox" name="actions" value={k} defaultChecked={rule ? rule.actions.includes(k) : k === "notify_admins"} />{l}</label>)}
        <p className="text-xs text-subtle">Ações são só internas: nunca cobram, suspendem ou enviam mensagens a clientes.</p>
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" value="1" defaultChecked={rule?.enabled} />Ativa (roda no agendamento a cada 5 minutos, uma vez por evento)</label>
      <button type="submit" name="op" value="simulate" formNoValidate className="h-9 rounded-lg border border-border px-3 text-sm text-muted hover:text-fg">Simular agora (não executa)</button>
    </ActionForm>
  );
}

async function Automations() {
  const s = await requireAdminPermission("operations.read");
  await auditAdminView(s.userId, "automacoes");
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "operations.manage");
  const [{ rules, runs }, clientStats] = await Promise.all([listRules(db), automationStats()]);
  return (
    <div className="space-y-6">
      <Section tour="auto-admin" title="Automações do SaaS" description="Gatilho → condições → ações, para a operação do App Assessor. Idempotentes por evento e sem loops.">
        {rules.length ? (
          <ul className="divide-y divide-border">
            {rules.map((r) => (
              <li key={r.id} className="py-3">
                <details>
                  <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 marker:hidden">
                    <span className="text-sm font-medium">{r.name} <span className="font-normal text-subtle">· {ADMIN_TRIGGERS[r.trigger] ?? r.trigger} · v{r.version}</span></span>
                    <StateBadge state={r.enabled ? "ok" : "unknown"} label={r.enabled ? "Ativa" : "Pausada"} />
                  </summary>
                  {canManage ? <div className="mt-3"><RuleForm rule={r} /></div> : null}
                </details>
              </li>
            ))}
          </ul>
        ) : <EmptyHint title="Nenhuma automação do SaaS">Crie a primeira abaixo, pausada, simule e só então ative.</EmptyHint>}
      </Section>
      {canManage ? <Section title="Nova automação"><RuleForm /></Section> : null}
      <Section title="Histórico de execuções">
        {runs.length ? <ul className="divide-y divide-border text-sm">{runs.map((r, i) => <li key={i} className="py-2"><span className="text-xs text-subtle">{new Date(r.created_at).toLocaleString("pt-BR")} · {r.status}</span><span className="block text-muted">{r.detail}</span></li>)}</ul>
          : <EmptyHint title="Sem execuções">Execuções aparecem quando uma automação ativa encontra o evento.</EmptyHint>}
      </Section>
      <Section title="Automações dos clientes" description="Contagem das automações criadas pelos assinantes (privadas; sem conteúdo).">
        <AdminTable tour="auto-clients" headers={["Modelo", "Status", "Execuções (30 dias)"]} rows={clientStats.map((r) => [r.template, r.status, r.n])} empty="Nenhuma execução nos últimos 30 dias." />
      </Section>
    </div>
  );
}

export default function Automacoes() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Automations /></Suspense>;
}
