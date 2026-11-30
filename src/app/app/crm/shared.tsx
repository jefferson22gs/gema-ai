import Link from "next/link";
import { Briefcase, Lock } from "lucide-react";
import { Tabs } from "@/components/app/tabs";
import { EmptyState, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import type { ServiceDeps } from "@/server/context";
import { crmAccess } from "@/server/services/crm";
import { listMembers } from "@/server/services/workspaces";
import { actorContext, requireSession, type Session } from "@/server/session";

export const CRM_TABS = [
  { href: "/app/crm", label: "Pipeline" },
  { href: "/app/crm/clientes", label: "Clientes e leads" },
];

export function CrmTabs() {
  return <Tabs label="Seções do CRM" tabs={CRM_TABS} />;
}

export type CrmContext = {
  s: Session;
  access: Awaited<ReturnType<typeof crmAccess>>;
  members: { id: string; name: string }[];
  run: <T>(fn: (d: ServiceDeps) => Promise<T>) => Promise<T>;
};

/** Sessão + permissões do CRM; retorna um estado vazio (JSX) quando não há acesso. */
export async function loadCrm(): Promise<{ ok: true; c: CrmContext } | { ok: false; view: React.ReactNode }> {
  const s = await requireSession();
  const ctx = actorContext(s);
  const { access, members } = await db.asUser(s.userId, async (q) => ({
    access: await crmAccess(q, ctx.workspaceId),
    members: await listMembers(q, ctx.workspaceId),
  }));
  if (!access.business) {
    return {
      ok: false,
      view: (
        <EmptyState icon={<Briefcase />} title="O CRM fica em um workspace empresarial"
          description="Crie (ou troque para) um workspace de empresa ou profissional para gerenciar clientes, pipeline e propostas."
          action={<Link href="/app/configuracoes" className={buttonVariants({ variant: "secondary" })}>Ir para Configurações</Link>} />
      ),
    };
  }
  if (!access.read) {
    return { ok: false, view: <EmptyState icon={<Lock />} title="Sem acesso ao CRM" description="Peça a quem administra o workspace para liberar o módulo CRM em Membros." /> };
  }
  return {
    ok: true,
    c: {
      s,
      access,
      members: members.map((m) => ({ id: m.user_id, name: m.full_name ?? "Membro" })),
      run: (fn) => db.asUser(s.userId, (q) => fn({ q, ctx })),
    },
  };
}

export function memberName(members: { id: string; name: string }[], id: string | null, me: string): string {
  if (!id) return "—";
  if (id === me) return "você";
  return members.find((m) => m.id === id)?.name.split(" ")[0] ?? "membro";
}

export const STATUS_TONE = { draft: "neutral", sent: "gold", accepted: "success", rejected: "danger", expired: "warning" } as const;

export function formatDate(d: string | null): string {
  return d ? d.split("-").reverse().join("/") : "—";
}
