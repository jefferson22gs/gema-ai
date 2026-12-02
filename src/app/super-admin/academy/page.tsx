import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { HelpAssistant } from "@/components/admin/help-assistant";
import { TourLauncher } from "@/components/admin/tour-launcher";
import { Section, StateBadge, type ServiceState } from "@/components/admin/ui";
import { Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { ADMIN_ITEMS } from "@/lib/admin/navigation";
import { TOURS } from "@/lib/admin/tours";
import { getAdminPrefs } from "@/server/admin/preferences";
import { auditAdminView } from "@/server/admin/queries";
import { readinessChecklist, type ReadinessState } from "@/server/admin/readiness";
import { requireAdminPermission } from "@/server/session";
import { lessonAction } from "./actions";

export const metadata: Metadata = { title: "Academy" };

const STATE: Record<ReadinessState, [ServiceState, string]> = {
  homologado: ["ok", "Homologado"], configurado: ["validation", "Configurado, falta validar"], pendente: ["degraded", "Pendente"], bloqueado: ["down", "Bloqueado"],
};

const TRACK_ZERO: { id: string; title: string; body: string; tour: string; href: string }[] = [
  { id: "zero.navegar", title: "1. Conhecer o painel", body: "Menu por categorias, busca Ctrl+K, alertas e tour de cada tela.", tour: "inicial", href: "/super-admin" },
  { id: "zero.indicadores", title: "2. Entender os indicadores", body: "MRR, assinantes, testes, conversão e o que significa “sem dados”.", tour: "/super-admin", href: "/super-admin" },
  { id: "zero.clientes", title: "3. Atender um cliente", body: "Buscar, abrir perfil 360°, estender teste, conceder cortesia e consultar a auditoria.", tour: "/super-admin/clientes", href: "/super-admin/clientes" },
  { id: "zero.assinaturas", title: "4. Cuidar das assinaturas", body: "Plano único, pagamentos, inadimplência e mudança de preço versionada.", tour: "/super-admin/assinaturas", href: "/super-admin/assinaturas" },
  { id: "zero.integracoes", title: "5. Integrações", body: "Onde ficam as chaves, como testar e o que cada status quer dizer.", tour: "/super-admin/integracoes", href: "/super-admin/integracoes" },
  { id: "zero.seguranca", title: "6. Segurança e equipe", body: "2 fatores, papéis, auditoria imutável e boas práticas.", tour: "/super-admin/equipe", href: "/super-admin/equipe" },
];

async function Academy() {
  const s = await requireAdminPermission("training.read");
  await auditAdminView(s.userId, "academy");
  const [prefs, checklist] = await Promise.all([getAdminPrefs(db, s.userId), readinessChecklist(db)]);
  const done = checklist.filter((c) => c.state === "homologado").length;
  const tours = Object.values(TOURS).filter((t) => t.id !== "inicial");
  const titleOf = (id: string) => ADMIN_ITEMS.find((i) => i.href.split("?")[0] === id)?.label ?? TOURS[id]?.title ?? id;
  return (
    <div className="space-y-6">
      <Section tour="academy-checklist" title="Preparando a plataforma para começar a vender" description={`${done} de ${checklist.length} itens homologados. Estado calculado com evidência real — ninguém marca à mão.`}>
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuemin={0} aria-valuemax={checklist.length} aria-valuenow={done} aria-label="Progresso da preparação">
          <div className="h-full bg-gold" style={{ width: `${(done / checklist.length) * 100}%` }} />
        </div>
        <ul className="divide-y divide-border">
          {checklist.map((c) => (
            <li key={c.key}>
              <details className="group py-3">
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 marker:hidden">
                  <span className="text-sm font-medium">{c.title}</span>
                  <StateBadge state={STATE[c.state][0]} label={STATE[c.state][1]} />
                </summary>
                <dl className="mt-3 grid gap-1 text-xs text-muted sm:grid-cols-[auto_1fr] sm:gap-x-3">
                  <dt className="text-subtle">O que falta</dt><dd>{c.missing}</dd>
                  <dt className="text-subtle">Impacto</dt><dd>{c.impact}</dd>
                  <dt className="text-subtle">Como resolver</dt><dd>{c.howTo}</dd>
                  <dt className="text-subtle">Evidência</dt><dd>{c.evidence}</dd>
                </dl>
                <Link href={c.href} className="mt-2 inline-block text-xs text-gold hover:underline">Abrir a tela de configuração →</Link>
              </details>
            </li>
          ))}
        </ul>
      </Section>

      <Section tour="academy-tracks" title="Trilha: Como administrar o App Assessor do zero" description="Marque cada lição ao concluir. Cada uma abre o tour da tela correspondente.">
        <ul className="grid gap-3 md:grid-cols-2">
          {TRACK_ZERO.map((l) => {
            const isDone = prefs.academy[l.id]?.done === true;
            return (
              <li key={l.id} className="rounded-xl border border-border p-4">
                <p className="flex items-center gap-2 text-sm font-medium">{isDone ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <Circle className="size-4 text-subtle" aria-hidden />}{l.title}</p>
                <p className="mt-1 text-xs text-muted">{l.body}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <TourLauncher id={l.tour} label="Iniciar tour" />
                  <Link href={l.href} className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs text-muted hover:text-fg">Abrir tela</Link>
                  <form action={lessonAction}>
                    <input type="hidden" name="lesson" value={l.id} /><input type="hidden" name="done" value={isDone ? "0" : "1"} />
                    <button type="submit" className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs text-muted hover:text-fg">{isDone ? "Desmarcar" : "Marcar como concluída"}</button>
                  </form>
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Tours de cada tela" description="Concluídos ficam marcados; pausados retomam de onde pararam.">
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <li className="flex items-center justify-between gap-2 rounded-xl border border-gold/50 bg-gold-soft p-3 text-sm"><span>Tour completo do Control Center</span><TourLauncher id="inicial" label={prefs.tours.inicial?.status === "completed" ? "Refazer" : "Iniciar"} from={prefs.tours.inicial?.status === "paused" ? prefs.tours.inicial.step : 0} /></li>
          {tours.map((t) => {
            const p = prefs.tours[t.id];
            return (
              <li key={t.id} className="flex items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
                <span>{titleOf(t.id)} <span className="block text-xs text-subtle">{t.steps.length} passos{p ? ` · ${p.status === "completed" ? "concluído" : p.status === "paused" ? `pausado no passo ${p.step + 1}` : "em andamento"}` : ""}</span></span>
                <TourLauncher id={t.id} label={p?.status === "paused" ? "Retomar" : p?.status === "completed" ? "Refazer" : "Iniciar"} from={p?.status === "paused" ? p.step : 0} />
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Assistente de ajuda" description="Responde com base na documentação do painel. Não executa operações nem acessa dados de clientes.">
        <HelpAssistant />
      </Section>

      <Section title="Guias e manual" description="Documentação completa no repositório (docs/admin).">
        <ul className="grid gap-1 text-sm text-muted sm:grid-cols-2">
          {["OWNER_MANUAL", "NAVIGATION_MAP", "ADMIN_PERMISSIONS", "INTEGRATIONS_GUIDE", "GUIDED_TOURS", "ACADEMY", "PRODUCTION_CHECKLIST"].map((d) => <li key={d}>docs/admin/{d}.md</li>)}
        </ul>
      </Section>
    </div>
  );
}

export default function AcademyPage() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Academy /></Suspense>;
}
