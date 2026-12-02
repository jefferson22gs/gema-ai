import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  ArrowRight, BellRing, Briefcase, CalendarClock, CheckCircle2, FileText, Home as HomeIcon, Landmark, Lock, MessageCircle, Smartphone,
  Sparkles, Users, Wallet,
} from "lucide-react";
import { BrandMark } from "@/components/brand";
import { WhatsAppPreview } from "@/components/site/whatsapp-preview";
import { Skeleton, buttonVariants } from "@/components/ui/primitives";
import { db, isDatabaseConfigured } from "@/lib/db";
import { AVAILABILITY, COMMERCIAL_FAQ, COMMERCIAL_FEATURES, FEATURE_GROUPS } from "@/lib/marketing/catalog";
import { formatCents } from "@/lib/money";
import { AGENTS } from "@/server/ai/agents";
import { listPublicPlans } from "@/server/billing/plans";
import { headers } from "next/headers";
import { trackServer } from "@/server/admin/site-tracking";
import { splitHeadline } from "@/lib/marketing/headline";
import { DEFAULT_SITE_CONTENT, publishedSiteContent, type SiteContent } from "@/server/admin/site-content";

/** SEO vem do conteúdo publicado no Control Center (padrão do código enquanto não houver publicação). */
export async function generateMetadata(): Promise<Metadata> {
  const { content } = await siteContent();
  return {
    title: { absolute: content.seo.title },
    description: content.seo.description,
    alternates: { canonical: "/" },
    openGraph: content.seo.ogImage ? { images: [content.seo.ogImage] } : undefined,
  };
}

async function siteContent() {
  if (!isDatabaseConfigured()) return { content: DEFAULT_SITE_CONTENT, version: null };
  await connection();
  return publishedSiteContent(db);
}

const BEFORE = ["Anotações espalhadas", "Planilhas desatualizadas", "Compromissos esquecidos", "Gastos sem categoria", "Documentos perdidos", "Vários aplicativos"];
const AFTER = ["Informações centralizadas", "Finanças organizadas", "Lembretes no horário", "Agenda com conflitos avisados", "Documentos com busca", "Um assistente para pedir"];

const PROFILES = [
  { icon: Wallet, title: "Quem quer organizar as finanças", text: "Despesas, cartões, orçamento e metas, com projeções separadas do que já aconteceu.", href: "/planos" },
  { icon: CalendarClock, title: "Profissionais com rotina cheia", text: "Compromissos, conflitos, tarefas e prazos numa visão só.", href: "/planos" },
  { icon: Users, title: "Famílias", text: "Despesas divididas, listas compartilhadas e o que é pessoal continua pessoal.", href: "/planos" },
  { icon: Briefcase, title: "Autônomos e pequenas empresas", text: "Clientes, propostas, contas a pagar e receber e DRE gerencial.", href: "/planos" },
] as const;

const SECURITY = [
  "Suas informações ficam separadas das de outras contas e workspaces",
  "Permissões por pessoa e por módulo em espaços compartilhados",
  "Documentos em armazenamento privado, com acesso por link temporário",
  "Ações sensíveis pedem a sua confirmação; pagamentos e transferências não são feitos pelo assistente",
  "Open Finance, quando disponível, somente leitura e revogável",
  "Exportação e exclusão dos seus dados em Configurações",
];

/** Agentes reais do catálogo do assistente (src/server/ai/agents.ts). */
const AGENT_STATUS: Record<string, string> = { available: "Beta", partial: "Beta parcial", planned: "Em breve" };

async function PlanPeek() {
  await connection();
  if (!isDatabaseConfigured()) return <p className="text-sm text-[#c9d6f2]">Consulte o plano vigente na página do plano.</p>;
  const plans = await db.asService((q) => listPublicPlans(q)).catch(() => []);
  const p = plans.find((x) => x.highlight) ?? plans[0];
  if (!p) return <p className="text-sm text-[#c9d6f2]">Consulte o plano vigente na página do plano.</p>;
  return (
    <div className="max-w-xl rounded-2xl border border-[#86efac]/60 bg-white/[0.06] p-6">
      <p className="text-sm font-semibold uppercase tracking-[0.18em] text-[#86efac]">{p.name}</p>
      <p className="mt-3 text-4xl font-semibold tabular-nums text-white">{formatCents(p.price_cents)}<span className="text-base font-normal text-[#c9d6f2]">/mês</span></p>
      <p className="mt-3 text-sm leading-snug text-[#c9d6f2]">{p.description}</p>
      <p className="mt-3 text-sm text-[#c9d6f2]">Mensal, sem fidelidade.{p.trial_days > 0 ? ` Teste de ${p.trial_days} dias sem cartão.` : ""}</p>
    </div>
  );
}

/** Abertura editável no Control Center. Texto puro (React escapa); a quebra visual usa o primeiro ponto final. */
function HeroText({ c }: { c: SiteContent }) {
  const [first, rest] = splitHeadline(c.hero.headline);
  return (
    <>
      <Eyebrow dark>{c.hero.eyebrow}</Eyebrow>
      <h1 className="landing-h1 mt-5">{first}{rest ? <><br /><span className="text-[#86efac]">{rest}</span></> : null}</h1>
      <p className="mt-6 max-w-xl text-lg leading-relaxed text-[#c9d6f2]">{c.hero.subheadline}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link href="/cadastro" className="landing-cta">{c.hero.primaryCta} <ArrowRight className="size-4" /></Link>
        <Link href="/demo" className="landing-cta-ghost">{c.hero.secondaryCta}</Link>
      </div>
    </>
  );
}

async function HeroFromCms() {
  const { content } = await siteContent();
  return <HeroText c={content} />;
}

/** Faixa de aviso opcional (CMS) e perguntas adicionais publicadas no Control Center. */
async function Track() {
  await connection();
  const h = await headers();
  await trackServer("page_view", "/", h.get("user-agent"));
  return null;
}

async function CmsBanner() {
  const { content } = await siteContent();
  if (!content.banner.enabled || !content.banner.text) return null;
  return (
    <div className="border-b border-border bg-gold-soft px-4 py-2 text-center text-sm text-fg">
      {content.banner.href ? <Link href={content.banner.href} className="underline-offset-4 hover:underline">{content.banner.text}</Link> : content.banner.text}
    </div>
  );
}

async function CmsFaq() {
  const { content } = await siteContent();
  return (
    <>
      {content.faq.map(({ q, a }) => (
        <details key={q} className="group py-4">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-fg marker:hidden">
            {q}<span aria-hidden className="text-gold transition-transform group-open:rotate-45">+</span>
          </summary>
          <p className="mt-3 text-muted">{a}</p>
        </details>
      ))}
    </>
  );
}

/** Seção que o Control Center pode ocultar. O padrão (sem publicação) é visível; falha de leitura não oculta nada. */
async function CmsSectionGate({ id, children }: { id: string; children: React.ReactNode }) {
  const { content } = await siteContent();
  return content.sections.find((x) => x.id === id)?.visible === false ? null : <>{children}</>;
}
function CmsSection({ id, children }: { id: string; children: React.ReactNode }) {
  return <Suspense fallback={children}><CmsSectionGate id={id}>{children}</CmsSectionGate></Suspense>;
}

function Eyebrow({ children, dark }: { children: React.ReactNode; dark?: boolean }) {
  return <p className={`text-xs font-semibold uppercase tracking-[0.22em] ${dark ? "text-[#86efac]" : "text-gold"}`}>{children}</p>;
}

export default function Home() {
  const groups = FEATURE_GROUPS.map((g) => ({ g, items: COMMERCIAL_FEATURES.filter((f) => f.module === g) })).filter((x) => x.items.length);
  const agents = AGENTS.filter((a) => a.key !== "orchestrator");
  return (
    <div className="landing">
      <Suspense fallback={null}><Track /><CmsBanner /></Suspense>
      {/* 1. Abertura — tese: uma conversa que vira registro organizado */}
      <section className="landing-dark relative overflow-hidden">
        <div aria-hidden className="landing-glow" />
        <div className="relative mx-auto grid max-w-6xl gap-12 px-4 pb-20 pt-14 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:pb-28 lg:pt-20">
          <div className="rise">
            <Suspense fallback={<HeroText c={DEFAULT_SITE_CONTENT} />}><HeroFromCms /></Suspense>
            <p className="mt-4 text-sm text-[#9fb2d6]">A demonstração é gratuita e não precisa de cadastro.</p>
          </div>
          <div className="rise [animation-delay:120ms]" id="produto">
            <WhatsAppPreview />
          </div>
        </div>
      </section>

      {/* 2. Benefícios imediatos */}
      <section aria-label="Benefícios" className="border-b border-border bg-bg">
        <ul className="mx-auto grid max-w-6xl grid-cols-2 gap-x-6 gap-y-5 px-4 py-8 text-sm sm:px-6 md:grid-cols-3 lg:grid-cols-6">
          {[[Sparkles, "Uma equipe de IA"], [Wallet, "Controle financeiro"], [CalendarClock, "Agenda organizada"], [FileText, "Documentos à mão"], [Smartphone, "Celular e computador"], [Lock, "Privacidade e controle"]].map(([Icon, t]) => {
            const I = Icon as typeof Sparkles;
            return <li key={t as string} className="flex items-center gap-2.5 text-fg"><I className="size-4 shrink-0 text-gold" aria-hidden />{t as string}</li>;
          })}
        </ul>
      </section>

      {/* 3. Dor → solução */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="carga">
        <div className="max-w-3xl">
          <Eyebrow>Por que existe</Eyebrow>
          <h2 id="carga" className="landing-h2 mt-4">Você não precisa carregar tudo na cabeça.</h2>
          <p className="mt-5 text-lg leading-relaxed text-muted">
            Contas para pagar, compromissos para lembrar, gastos para acompanhar, documentos para achar, uma família para cuidar e, às vezes,
            uma empresa para administrar. O App Assessor reúne isso em um só lugar e ajuda a organizar, acompanhar e executar.
          </p>
        </div>
        <div className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-border bg-border md:grid-cols-2">
          <div className="bg-bg-elevated p-7">
            <p className="text-sm font-semibold text-subtle">Antes</p>
            <ul className="mt-4 space-y-3">{BEFORE.map((b) => <li key={b} className="text-muted line-through decoration-[#94a3b8]/60">{b}</li>)}</ul>
          </div>
          <div className="bg-surface p-7">
            <p className="text-sm font-semibold text-gold">Com o App Assessor</p>
            <ul className="mt-4 space-y-3">{AFTER.map((a) => <li key={a} className="flex items-center gap-2.5 text-fg"><CheckCircle2 className="size-4 shrink-0 text-success" aria-hidden />{a}</li>)}</ul>
          </div>
        </div>
        <p className="mt-8 text-lg font-medium text-fg">Menos preocupação com a organização. Mais tempo para o que importa.</p>
      </section>

      <CmsSection id="whatsapp">
      {/* 4. WhatsApp — arquitetura do número único */}
      <section id="whatsapp" className="border-y border-border bg-bg-elevated" aria-labelledby="wa-h">
        <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <Eyebrow>WhatsApp · {AVAILABILITY.validation}</Eyebrow>
            <h2 id="wa-h" className="landing-h2 mt-4">Um assessor inteiro dentro do seu WhatsApp.</h2>
            <p className="mt-5 text-lg leading-relaxed text-muted">Mande uma mensagem, um áudio ou uma foto. Sem aprender um sistema novo.</p>
            <p className="mt-4 rounded-xl border border-border bg-surface p-4 text-sm text-muted">
              O canal de produção do WhatsApp está em homologação. Até lá, use o assistente pelo painel; a conversa ao lado é uma simulação.
            </p>
          </div>
          <ol className="space-y-5">
            {[
              ["Um número oficial para todos", "Você não conecta o seu WhatsApp por QR Code. Só manda mensagem para o número do App Assessor."],
              ["Vínculo seguro em um toque", "O app abre o WhatsApp com um código de uso único. Enviar a mensagem comprova que o número é seu."],
              ["Conversa só sua", "Cada pessoa é reconhecida pelo número vinculado e conversa apenas sobre os próprios dados."],
              ["Tudo aparece no painel", "O que você registra pela conversa entra no financeiro, na agenda ou nas tarefas da sua conta."],
              ["Ações sensíveis pedem o app", "Para operações sensíveis, um link de aprovação abre no app e exige o seu login."],
            ].map(([t, d], i) => (
              <li key={t} className="grid grid-cols-[2rem_1fr] gap-3">
                <span className="mt-0.5 text-sm font-semibold tabular-nums text-gold">{i + 1}</span>
                <div><p className="font-semibold text-fg">{t}</p><p className="mt-1 text-muted">{d}</p></div>
              </li>
            ))}
          </ol>
        </div>
      </section>
      </CmsSection>

      <CmsSection id="assessores">
      {/* 5. Assessores — catálogo real */}
      <section id="assessores" className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="ag-h">
        <div className="max-w-3xl">
          <Eyebrow>Sua equipe</Eyebrow>
          <h2 id="ag-h" className="landing-h2 mt-4">Você não precisa contratar uma equipe inteira.</h2>
          <p className="mt-5 text-lg text-muted">Uma conversa → o App Assessor entende → chama o especialista certo → usa as ferramentas daquela área → devolve o resultado.</p>
        </div>
        <ul className="mt-12 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((a) => (
            <li key={a.key} className="bg-surface p-6">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-fg">{a.name} <span className="font-normal text-subtle">· {a.title}</span></p>
                <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-subtle">{AGENT_STATUS[a.status]}</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-muted">{a.description}</p>
            </li>
          ))}
        </ul>
      </section>
      </CmsSection>

      {/* 6. Ecossistema — catálogo comercial com disponibilidade */}
      <section className="landing-dark" aria-labelledby="eco-h">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28">
          <Eyebrow dark>Tudo num lugar</Eyebrow>
          <h2 id="eco-h" className="landing-h2 mt-4 text-white">Tudo o que você precisa, com o status de cada coisa.</h2>
          <p className="mt-5 max-w-2xl text-lg text-[#c9d6f2]">Mostramos o que já dá para usar e o que ainda depende de homologação com parceiros. Sem promessa antes da hora.</p>
          <div className="mt-12 grid gap-10 md:grid-cols-2 lg:grid-cols-3">
            {groups.map(({ g, items }) => (
              <div key={g}>
                <p className="text-sm font-semibold text-[#86efac]">{g}</p>
                <ul className="mt-3 divide-y divide-white/10 border-y border-white/10">
                  {items.map((f) => (
                    <li key={f.id} className="py-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <p className="font-medium text-white">{f.name}</p>
                        <span className="shrink-0 text-[11px] text-[#9fb2d6]">{AVAILABILITY[f.status]}</span>
                      </div>
                      <p className="mt-1 text-sm text-[#c9d6f2]">{f.benefit}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <Link href="/recursos" className="landing-cta-ghost mt-12">Ver todas as funcionalidades <ArrowRight className="size-4" /></Link>
        </div>
      </section>

      <CmsSection id="funcionalidades">
      {/* 7. Finanças, agenda e proatividade — demonstração real */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="dem-h">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
          <div>
            <Eyebrow>Entenda seu dinheiro</Eyebrow>
            <h2 id="dem-h" className="landing-h2 mt-4">Não precisa imaginar. Experimente.</h2>
            <p className="mt-5 text-lg leading-relaxed text-muted">
              A demonstração usa o mesmo motor de cálculo do produto com dados fictícios: saldo projetado, despesas por categoria, cartões com
              simulação de parcelas, metas e agenda com conflitos. Nada é gravado e nenhuma mensagem é enviada.
            </p>
            <ul className="mt-6 space-y-2 text-muted">
              {["Quanto gastei este mês?", "Qual será o impacto de uma nova parcela?", "Quanto falta para minha meta?", "Quais contas vencem nesta semana?"].map((q) => (
                <li key={q} className="flex gap-2.5"><MessageCircle className="mt-1 size-4 shrink-0 text-gold" aria-hidden />“{q}”</li>
              ))}
            </ul>
            <Link href="/demo" className={buttonVariants({ size: "lg", className: "mt-8" })}>Abrir a demonstração <ArrowRight /></Link>
          </div>
          <figure className="rounded-2xl border border-border bg-surface p-5 shadow-card">
            <figcaption className="mb-4 flex items-center justify-between text-xs text-subtle"><span>Briefing do dia · ilustrativo</span><BellRing className="size-4" aria-hidden /></figcaption>
            <p className="text-lg font-semibold text-fg">Bom dia! Hoje você tem:</p>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2">
              {[[CalendarClock, "3 compromissos", "o primeiro às 9h"], [CheckCircle2, "2 tarefas prioritárias", "uma vence hoje"], [Wallet, "1 conta a vencer", "luz · hoje"], [Landmark, "1 meta para acompanhar", "Reserva · 62%"]].map(([Icon, t, d]) => {
                const I = Icon as typeof Sparkles;
                return (
                  <li key={t as string} className="rounded-xl border border-border bg-bg-elevated p-4">
                    <I className="size-4 text-gold" aria-hidden />
                    <p className="mt-2 font-medium text-fg">{t as string}</p>
                    <p className="text-sm text-muted">{d as string}</p>
                  </li>
                );
              })}
            </ul>
            <p className="mt-4 text-xs text-subtle">Exemplo de briefing com dados fictícios. A entrega automática depende dos canais configurados.</p>
          </figure>
        </div>
      </section>
      </CmsSection>

      <CmsSection id="familia_empresa">
      {/* 8. Família e empresa */}
      <section className="border-y border-border bg-bg-elevated" aria-label="Família e empresa">
        <div className="mx-auto grid max-w-6xl px-4 sm:px-6 lg:grid-cols-2">
          <div id="familia" className="py-16 lg:pr-12 lg:py-24">
            <HomeIcon className="size-6 text-gold" aria-hidden />
            <h2 className="landing-h3 mt-4">Uma família mais organizada começa aqui.</h2>
            <p className="mt-4 text-muted">Despesas divididas, listas de compras, agenda e metas compartilhadas — com cada pessoa no próprio acesso e o que é pessoal continuando privado.</p>
            <Link href="/planos" className={buttonVariants({ variant: "link", className: "mt-4 px-0" })}>Família incluída no plano <ArrowRight /></Link>
          </div>
          <div id="empresa" className="border-t border-border py-16 lg:border-l lg:border-t-0 lg:pl-12 lg:py-24">
            <Briefcase className="size-6 text-gold" aria-hidden />
            <h2 className="landing-h3 mt-4">Mais controle sobre o seu negócio.</h2>
            <p className="mt-4 text-muted">Clientes e oportunidades, propostas, contas a pagar e receber, fornecedores e DRE gerencial, separados das finanças pessoais.</p>
            <Link href="/planos" className={buttonVariants({ variant: "link", className: "mt-4 px-0" })}>Empresa incluída no plano <ArrowRight /></Link>
          </div>
        </div>
      </section>
      </CmsSection>

      {/* 9. Para quem */}
      <section id="para-quem" className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="pq-h">
        <Eyebrow>Para quem é</Eyebrow>
        <h2 id="pq-h" className="landing-h2 mt-4">Feito para rotinas reais.</h2>
        <ul className="mt-12 grid gap-6 sm:grid-cols-2">
          {PROFILES.map(({ icon: Icon, title, text, href }) => (
            <li key={title} className="flex gap-4">
              <Icon className="mt-1 size-5 shrink-0 text-gold" aria-hidden />
              <div><p className="font-semibold text-fg">{title}</p><p className="mt-1 text-muted">{text}</p>
                <Link href={href} className="mt-2 inline-flex items-center gap-1 text-sm text-gold hover:underline">Ver o plano indicado <ArrowRight className="size-3.5" /></Link></div>
            </li>
          ))}
        </ul>
      </section>

      {/* 10. Dispositivos */}
      <section id="dispositivos" className="border-y border-border bg-bg-elevated" aria-labelledby="dv-h">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
          <div>
            <Eyebrow>Em todos os dispositivos</Eyebrow>
            <h2 id="dv-h" className="landing-h2 mt-4">Seu assessor acompanha você.</h2>
            <p className="mt-5 text-muted">Use pelo navegador no computador ou instale no celular como aplicativo (PWA), sem loja de aplicativos.</p>
          </div>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-border bg-surface p-5"><dt className="font-semibold text-fg">iPhone</dt><dd className="mt-2 text-sm text-muted">Abra no Safari → Compartilhar → Adicionar à Tela de Início.</dd></div>
            <div className="rounded-xl border border-border bg-surface p-5"><dt className="font-semibold text-fg">Android</dt><dd className="mt-2 text-sm text-muted">Abra no Chrome → menu → Instalar aplicativo.</dd></div>
          </dl>
        </div>
      </section>

      <CmsSection id="seguranca">
      {/* 11. Segurança */}
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="sg-h">
        <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <Lock className="size-6 text-gold" aria-hidden />
            <h2 id="sg-h" className="landing-h2 mt-4">Sua vida é pessoal. Seus dados também.</h2>
            <p className="mt-5 text-muted">Organizar suas informações sem tirar de você o controle sobre elas.</p>
            <Link href="/seguranca" className={buttonVariants({ variant: "link", className: "mt-4 px-0" })}>Como protegemos seus dados <ArrowRight /></Link>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {SECURITY.map((s) => <li key={s} className="flex gap-3 rounded-xl border border-border bg-surface p-4 text-sm text-muted"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />{s}</li>)}
          </ul>
        </div>
      </section>
      </CmsSection>

      <CmsSection id="plano">
      {/* 12. Planos — fonte: banco */}
      <section className="landing-dark" aria-labelledby="pl-h">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-24">
          <Eyebrow dark>Plano único</Eyebrow>
          <h2 id="pl-h" className="landing-h2 mt-4 text-white">Um plano. Todos os assessores.</h2>
          <div className="mt-10"><Suspense fallback={<Skeleton className="h-40" />}><PlanPeek /></Suspense></div>
          <p className="mt-6 text-sm text-[#9fb2d6]">Integrações incluídas seguem o status de homologação mostrado acima.</p>
          <Link href="/planos" className="landing-cta mt-8">Ver tudo o que está incluído <ArrowRight className="size-4" /></Link>
        </div>
      </section>
      </CmsSection>

      <CmsSection id="faq">
      {/* 13. Perguntas */}
      <section id="perguntas" className="mx-auto max-w-3xl px-4 py-20 sm:px-6 lg:py-28" aria-labelledby="faq-h">
        <h2 id="faq-h" className="landing-h2">Perguntas frequentes</h2>
        <div className="mt-8 divide-y divide-border border-y border-border">
          {COMMERCIAL_FAQ.map(([q, a]) => (
            <details key={q} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium text-fg marker:hidden">
                {q}<span aria-hidden className="text-gold transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-muted">{a}</p>
            </details>
          ))}
          <Suspense fallback={null}><CmsFaq /></Suspense>
        </div>
      </section>
      </CmsSection>

      {/* 14. Fechamento */}
      <section className="landing-dark relative overflow-hidden" aria-labelledby="fim-h">
        <div aria-hidden className="landing-glow" />
        <div className="relative mx-auto max-w-4xl px-4 py-24 text-center sm:px-6">
          <BrandMark className="mx-auto size-12 text-white" />
          <h2 id="fim-h" className="landing-h2 mt-6 text-white">Uma nova forma de organizar sua vida começa agora.</h2>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-[#c9d6f2]">Mais clareza nas finanças. Mais organização na rotina. Mais tempo para viver.</p>
          <div className="mt-9 flex flex-wrap justify-center gap-3">
            <Link href="/cadastro" className="landing-cta">Quero meu App Assessor <ArrowRight className="size-4" /></Link>
            <Link href="/demo" className="landing-cta-ghost">Experimentar a demonstração</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
