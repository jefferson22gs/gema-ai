import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { Check } from "lucide-react";
import { Alert, Skeleton, buttonVariants } from "@/components/ui/primitives";
import { db, isDatabaseConfigured } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { listFeatures, listPublicPlans, type PlanRow } from "@/server/billing/plans";

export const metadata: Metadata = {
  title: "Plano",
  description: "Um único plano com todos os módulos do App Assessor: finanças, agenda, tarefas, documentos, família, empresa e assistente.",
};

const faq = [
  ["Existe mais de um plano?", "Não. Há um único plano com todos os módulos. Os limites de uso abaixo valem para todos os assinantes."],
  ["Preciso de cartão para testar?", "Não. O período de teste não exige cartão. Nenhuma cobrança é feita sem que você contrate a assinatura."],
  ["Tem fidelidade?", "Não. A assinatura é mensal e pode ser cancelada quando quiser; o acesso segue até o fim do período já pago."],
  ["O que acontece quando o teste termina?", "Seus dados continuam seus: finanças manuais, agenda, tarefas e documentos seguem acessíveis. Recursos da assinatura (WhatsApp, Open Finance, automações) ficam pausados até a contratação."],
  ["Os recursos em validação estão incluídos?", "Sim, entram no mesmo plano assim que forem liberados. Enquanto estiverem em validação, aparecem com esse status na página inicial."],
  ["Posso exportar ou excluir meus dados?", "Sim, a qualquer momento em Configurações, conforme a LGPD."],
  ["O App Assessor é consultoria financeira?", "Não. É uma ferramenta de organização; não substitui profissionais regulamentados."],
];

/** Limites reais do plano no banco, em linguagem de quem usa. Nunca "ilimitado". */
function planLimits(p: PlanRow): string[] {
  const n = (v: number | undefined) => (v ?? 0).toLocaleString("pt-BR");
  const out: string[] = [];
  if (p.limits.ai_messages_month) out.push(`${n(p.limits.ai_messages_month)} mensagens ao assistente por mês`);
  if (p.limits.whatsapp_messages_month) out.push(`${n(p.limits.whatsapp_messages_month)} mensagens pelo WhatsApp por mês`);
  const mb = p.limits.storage_mb ?? 0;
  if (mb) out.push(mb >= 1024 ? `${Math.round(mb / 1024)} GB para documentos` : `${mb} MB para documentos`);
  if (p.limits.automations) out.push(`${n(p.limits.automations)} automações ativas`);
  if ((p.limits.members ?? 1) > 1) out.push(`Até ${n(p.limits.members)} pessoas por espaço (família ou empresa)`);
  if (p.limits.bank_connections) out.push(`${n(p.limits.bank_connections)} conexões bancárias (Open Finance)`);
  return out;
}

async function PlanCard() {
  await connection(); // preço e limites vêm do banco a cada requisição (editáveis no Super Admin)
  if (!isDatabaseConfigured()) {
    return <Alert tone="warning" title="Plano indisponível">O catálogo ainda não foi configurado neste ambiente.</Alert>;
  }
  const { plans, features } = await db.asService(async (q) => ({ plans: await listPublicPlans(q), features: await listFeatures(q) }));
  const plan = plans.find((p) => p.highlight) ?? plans[0];
  if (!plan) return <Alert tone="warning" title="Nenhum plano disponível">Volte em breve.</Alert>;
  const included = features.filter((f) => plan.features.includes(f.key));
  return (
    <section aria-labelledby="plano-unico" className="mt-10 grid gap-8 rounded-3xl border border-gold/50 bg-surface p-6 shadow-card sm:p-10 lg:grid-cols-[0.9fr_1.1fr]">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">Plano único</p>
        <h2 id="plano-unico" className="mt-3 text-2xl font-semibold tracking-tight">{plan.name}</h2>
        <p className="mt-2 text-muted">{plan.description}</p>
        <p className="mt-6 text-5xl font-semibold tracking-tight tabular-nums">
          {formatCents(plan.price_cents)}<span className="text-base font-normal text-muted">/mês</span>
        </p>
        <p className="mt-2 text-sm text-muted">Mensal, sem fidelidade. Todos os módulos incluídos.</p>
        <Link href="/cadastro" className={buttonVariants({ variant: "primary", className: "mt-6 w-full sm:w-auto" })}>
          {plan.trial_days > 0 ? `Começar teste de ${plan.trial_days} dias` : "Criar minha conta"}
        </Link>
        {plan.trial_days > 0 ? <p className="mt-3 text-xs text-subtle">Teste sem cartão. Nenhuma cobrança sem sua contratação.</p> : null}
        <h3 className="mt-8 text-sm font-semibold">Limites de uso</h3>
        <ul className="mt-3 space-y-2 text-sm text-muted">
          {planLimits(plan).map((i) => <li key={i} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{i}</li>)}
        </ul>
      </div>
      <div>
        <h3 className="text-sm font-semibold">Tudo o que está incluído</h3>
        <ul className="mt-3 grid gap-x-6 gap-y-2 text-sm text-muted sm:grid-cols-2">
          {included.map((f) => <li key={f.key} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{f.label}</li>)}
        </ul>
      </div>
    </section>
  );
}

export default function Planos() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">Plano</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Um plano. Todos os assessores.</h1>
      <p className="mt-3 max-w-2xl text-muted">Finanças, agenda, tarefas, documentos, família, empresa e assistente em uma única assinatura mensal, em reais.</p>
      <Suspense fallback={<Skeleton className="mt-10 h-96" />}><PlanCard /></Suspense>
      <section className="mt-20 max-w-3xl" aria-labelledby="faq">
        <h2 id="faq" className="text-2xl font-semibold tracking-tight">Perguntas frequentes</h2>
        <div className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface">
          {faq.map(([q, a]) => (
            <details key={q} className="group px-5 py-4">
              <summary className="cursor-pointer list-none font-medium marker:hidden">{q}</summary>
              <p className="mt-2 text-sm text-muted">{a}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
