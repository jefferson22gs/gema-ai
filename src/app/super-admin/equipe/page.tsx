import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm, F, inputCls } from "@/components/admin/action-form";
import { Section, StateBadge } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { maskPii } from "@/lib/utils";
import { listAdmins } from "@/server/admin/operations";
import { ADMIN_PERMISSIONS, hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { requireAdminPermission } from "@/server/session";
import { mfaPolicyAction, teamAction } from "../occ-actions";

export const metadata: Metadata = { title: "Equipe e permissões" };
const ROLES: [string, string, string][] = [
  ["super_admin", "Owner", "Tudo, inclusive equipe, preço e configurações."],
  ["admin", "Administrador", "Operação: clientes, suporte, monitoramento; só lê o resto."],
  ["finance", "Financeiro", "Assinaturas, cobranças, custos e simulador."],
  ["support", "Suporte", "Chamados e consulta de clientes e integrações."],
  ["marketing", "Marketing", "Landing page, campanhas e afiliados."],
  ["technical", "Técnico", "Integrações, IA, automações e monitoramento."],
  ["auditor", "Auditor", "Somente leitura de tudo, sem nenhuma ação."],
];

async function Team() {
  const s = await requireAdminPermission("team.manage");
  await auditAdminView(s.userId, "equipe");
  const [admins, [flag]] = await Promise.all([listAdmins(db), db.asService((q) => q.query<{ enabled: boolean }>("select enabled from feature_flags where key = 'admin.require_mfa'"))]);
  return (
    <div className="space-y-6">
      <Section tour="team-list" title="Administradores" description="Papéis administrativos são separados dos papéis dentro dos workspaces dos clientes. Toda permissão é verificada no servidor.">
        <ul className="divide-y divide-border text-sm">
          {admins.map((a) => (
            <li key={a.user_id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <span><span className="font-medium">{a.name ?? "Sem nome"}</span> <span className="text-subtle">{maskPii(a.email)}</span></span>
              <span className="flex items-center gap-2">
                <StateBadge state={a.status === "active" ? "ok" : "down"} label={a.status === "active" ? "Ativo" : "Suspenso"} />
                <span className="rounded-md bg-surface-2 px-2 py-0.5 text-xs">{ROLES.find((r) => r[0] === a.role)?.[1] ?? a.role}</span>
                {a.user_id !== s.userId ? (
                  <ActionForm action={teamAction} submit="Remover" confirm="Remover o acesso administrativo." className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="op" value="remove" /><input type="hidden" name="userId" value={a.user_id} />
                  </ActionForm>
                ) : <span className="text-xs text-subtle">(você)</span>}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section tour="team-invite" title="Adicionar ou alterar administrador" description="A pessoa precisa ter conta no App Assessor. Dê o menor acesso necessário.">
          <ActionForm action={teamAction} submit="Salvar administrador" resetOnOk>
            <input type="hidden" name="op" value="upsert" />
            <F label="E-mail da conta"><input name="email" type="email" required className={inputCls} /></F>
            <div className="grid gap-3 sm:grid-cols-2">
              <F label="Papel"><select name="role" className={inputCls} defaultValue="support">{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></F>
              <F label="Situação"><select name="status" className={inputCls} defaultValue="active"><option value="active">Ativo</option><option value="suspended">Suspenso</option></select></F>
            </div>
          </ActionForm>
          <p className="mt-3 text-xs text-subtle">O último Owner ativo não pode ser removido, rebaixado nem suspenso (bloqueio no banco).</p>
        </Section>

        <Section tour="team-mfa" title="Autenticação em dois fatores" description="Política para todos os administradores.">
          <p className="mb-3 text-sm"><StateBadge state={flag?.enabled ? "ok" : "unknown"} label={flag?.enabled ? "Obrigatória" : "Opcional"} /></p>
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Cadastre seu código em <a href="/app/configuracoes" className="text-gold underline">Configurações da conta → Segurança</a>.</li>
            <li>Saia e entre de novo usando o código.</li>
            <li>Volte aqui e ative a obrigatoriedade.</li>
          </ol>
          <ActionForm action={mfaPolicyAction} submit={flag?.enabled ? "Tornar opcional" : "Exigir 2 fatores"} confirm={flag?.enabled ? "Reduzir a proteção dos administradores." : "Quem não tiver o código cadastrado perde o acesso ao painel."}>
            <input type="hidden" name="enable" value={flag?.enabled ? "0" : "1"} />
          </ActionForm>
        </Section>
      </div>

      <Section title="Matriz de permissões">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-xs">
            <thead><tr className="text-left text-subtle"><th className="pb-2 pr-3 font-medium">Permissão</th>{ROLES.map(([k, l]) => <th key={k} className="pb-2 pr-3 font-medium">{l}</th>)}</tr></thead>
            <tbody className="divide-y divide-border">
              {ADMIN_PERMISSIONS.map((p) => (
                <tr key={p}><td className="py-1.5 pr-3 text-muted">{p}</td>{ROLES.map(([k]) => <td key={k} className="pr-3">{hasAdminPermission(k, "active", p) ? <span className="text-success">✓<span className="sr-only">permitido</span></span> : <span className="text-subtle">—<span className="sr-only">negado</span></span>}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-4 grid gap-1 text-xs text-muted sm:grid-cols-2">{ROLES.map(([k, l, d]) => <li key={k}><strong className="text-fg">{l}:</strong> {d}</li>)}</ul>
      </Section>
    </div>
  );
}

export default function Equipe() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Team /></Suspense>;
}
