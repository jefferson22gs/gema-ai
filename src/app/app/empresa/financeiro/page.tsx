import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Briefcase, Lock, Receipt } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { BizPaymentForm } from "@/components/app/biz-payment-form";
import { BizTitleForm } from "@/components/app/biz-title-form";
import { CrmActionButton } from "@/components/app/crm-action-button";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { localDateString } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DRE_GROUP_LABEL, TITLE_STATUS_LABEL, isMonth, monthOf, shiftMonth, type DreGroup, type DreRegime, type TitleKind } from "@/server/finance/dre";
import { bizFinanceAccess, dre, listBizCategories, listCostCenters, listTitles, summarize, type TitleRow } from "@/server/services/business-finance";
import { crmAccess, listAccounts } from "@/server/services/crm";
import { actorContext, requireSession } from "@/server/session";
import { archiveCostCenterAction, cancelTitleAction, createCategoryAction, createCostCenterAction } from "./actions";

export const metadata: Metadata = { title: "Financeiro da empresa" };

const VIEWS = [
  { key: "pagar", label: "Contas a pagar" },
  { key: "receber", label: "Contas a receber" },
  { key: "dre", label: "DRE gerencial" },
  { key: "cadastros", label: "Centros de custo e categorias" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const fmtDate = (d: string | null) => (d ? d.split("-").reverse().join("/") : "—");
const monthLabel = (m: string) => new Date(`${m}-01T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });

async function Content({ searchParams }: { searchParams: PageProps<"/app/empresa/financeiro">["searchParams"] }) {
  const sp = await searchParams;
  const s = await requireSession();
  const ctx = actorContext(s);
  const today = localDateString(ctx.now, ctx.timezone);
  const access = await db.asUser(s.userId, (q) => bizFinanceAccess(q, ctx.workspaceId));
  if (!access.business) {
    return (
      <EmptyState icon={<Briefcase />} title="O financeiro empresarial fica em um workspace de empresa"
        description="Crie (ou troque para) um workspace de empresa ou profissional para controlar contas a pagar, a receber e a DRE."
        action={<Link href="/app/configuracoes" className={buttonVariants({ variant: "secondary" })}>Ir para Configurações</Link>} />
    );
  }
  if (!access.read) return <EmptyState icon={<Lock />} title="Sem acesso ao financeiro" description="Peça a quem administra o workspace para liberar o módulo Finanças em Membros." />;

  const view: View = VIEWS.some((v) => v.key === sp.ver) ? (sp.ver as View) : "pagar";
  const month = typeof sp.mes === "string" && isMonth(sp.mes) ? sp.mes : monthOf(today);
  const regime: DreRegime = sp.regime === "cash" ? "cash" : "accrual";
  const onlyOverdue = sp.vencidos === "1";

  const data = await db.asUser(s.userId, async (q) => {
    const d = { q, ctx };
    const pending = await listTitles(d, { status: "pending" });
    const categories = await listBizCategories(d);
    const costCenters = await listCostCenters(d);
    const crm = await crmAccess(q, ctx.workspaceId);
    return {
      pending,
      categories,
      costCenters,
      accounts: crm.read ? await listAccounts(d, { limit: 500 }) : [],
      statement: view === "dre" ? await dre(d, month, regime) : null,
      recent: view === "pagar" || view === "receber" ? await listTitles(d, { kind: view === "pagar" ? "payable" : "receivable", status: "all", limit: 50 }) : [],
    };
  });
  const summary = summarize(data.pending, today);
  const href = (patch: Record<string, string | undefined>) => {
    const p = new URLSearchParams();
    const merged = { ver: view, mes: month, regime, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    return `?${p.toString()}`;
  };

  return (
    <div className="space-y-6">
      <section aria-label="Resumo" className="grid gap-3 sm:grid-cols-4">
        <Card><CardBody><p className="text-xs text-muted">A pagar em aberto</p><p className="text-lg font-semibold tabular-nums">{formatCents(summary.payableOpenCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">A receber em aberto</p><p className="text-lg font-semibold tabular-nums">{formatCents(summary.receivableOpenCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">Vencidos a pagar</p><p className={cn("text-lg font-semibold tabular-nums", summary.payableOverdueCents && "text-danger")}>{formatCents(summary.payableOverdueCents)}</p></CardBody></Card>
        <Card><CardBody><p className="text-xs text-muted">Vencidos a receber</p><p className={cn("text-lg font-semibold tabular-nums", summary.receivableOverdueCents && "text-danger")}>{formatCents(summary.receivableOverdueCents)}</p></CardBody></Card>
      </section>
      {summary.overdueCount ? <Alert tone="warning" title={`${summary.overdueCount} título(s) vencido(s)`}>Destacados em vermelho nas listas. Registre a baixa ou ajuste o vencimento.</Alert> : null}

      <nav aria-label="Seções do financeiro" className="flex gap-1 overflow-x-auto border-b border-border">
        {VIEWS.map((v) => (
          <Link key={v.key} href={href({ ver: v.key, vencidos: undefined })} aria-current={v.key === view ? "page" : undefined}
            className={cn("shrink-0 border-b-2 px-3 pb-2.5 text-sm", v.key === view ? "border-gold text-fg" : "border-transparent text-muted hover:text-fg")}>{v.label}</Link>
        ))}
      </nav>

      {view === "pagar" || view === "receber" ? (
        <TitlesView kind={view === "pagar" ? "payable" : "receivable"} pending={data.pending} recent={data.recent} onlyOverdue={onlyOverdue} today={today}
          canWrite={access.write} toggleHref={href({ vencidos: onlyOverdue ? undefined : "1" })}
          form={access.write ? <BizTitleForm today={today} categories={data.categories.map((c) => ({ id: c.id, name: c.name, group: c.dre_group }))}
            costCenters={data.costCenters} accounts={data.accounts.map((a) => ({ id: a.id, name: a.name }))} /> : null} />
      ) : null}

      {view === "dre" && data.statement ? (
        <Card>
          <CardHeader title={`DRE gerencial — ${monthLabel(month)}`}
            description={regime === "accrual" ? "Regime de competência: cada título entra pelo valor integral no mês de competência." : "Regime de caixa: entram os pagamentos e recebimentos efetivos do mês (parciais inclusos, estornos não)."} />
          <CardBody className="space-y-5">
            <form className="flex flex-wrap items-end gap-3" aria-label="Período e regime da DRE">
              <input type="hidden" name="ver" value="dre" />
              <Field label="Mês" htmlFor="dre-mes"><Input id="dre-mes" name="mes" type="month" defaultValue={month} className="w-44" /></Field>
              <Field label="Regime" htmlFor="dre-regime">
                <Select id="dre-regime" name="regime" defaultValue={regime} className="w-44"><option value="accrual">Competência</option><option value="cash">Caixa</option></Select>
              </Field>
              <button className={buttonVariants({ variant: "secondary" })}>Ver DRE</button>
              <span className="flex gap-2 text-sm">
                <Link className="text-gold hover:underline" href={href({ mes: shiftMonth(month, -1) })}>← mês anterior</Link>
                <Link className="text-gold hover:underline" href={href({ mes: shiftMonth(month, 1) })}>próximo mês →</Link>
              </span>
            </form>
            <Statement st={data.statement} />
          </CardBody>
        </Card>
      ) : null}

      {view === "cadastros" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader title="Centros de custo" />
            <CardBody className="space-y-4">
              {data.costCenters.length ? (
                <ul className="divide-y divide-border text-sm">
                  {data.costCenters.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-2 py-2">
                      <span>{c.name}{c.code ? <span className="text-muted"> · {c.code}</span> : null}</span>
                      {access.write ? <CrmActionButton action={archiveCostCenterAction} fields={{ id: c.id }} variant="ghost" confirm={`Arquivar ${c.name}?`}>Arquivar</CrmActionButton> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm text-muted">Nenhum centro de custo.</p>}
              {access.write ? (
                <ActionForm action={createCostCenterAction} submitLabel="Criar centro de custo" className="grid gap-3 sm:grid-cols-[1fr_7rem]">
                  <Field label="Nome" htmlFor="cc-name"><Input id="cc-name" name="name" required maxLength={80} /></Field>
                  <Field label="Código" htmlFor="cc-code"><Input id="cc-code" name="code" maxLength={20} /></Field>
                </ActionForm>
              ) : null}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Categorias gerenciais" description="O grupo define a linha da DRE." />
            <CardBody className="space-y-4">
              <ul className="divide-y divide-border text-sm">
                {data.categories.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 py-2"><span>{c.name}</span><Badge>{DRE_GROUP_LABEL[c.dre_group]}</Badge></li>
                ))}
              </ul>
              {access.write ? (
                <ActionForm action={createCategoryAction} submitLabel="Criar categoria" className="grid gap-3 sm:grid-cols-2">
                  <Field label="Nome" htmlFor="cat-name"><Input id="cat-name" name="name" required maxLength={80} /></Field>
                  <Field label="Grupo da DRE" htmlFor="cat-group">
                    <Select id="cat-group" name="group" defaultValue="operating_expense">
                      {(Object.keys(DRE_GROUP_LABEL) as DreGroup[]).map((g) => <option key={g} value={g}>{DRE_GROUP_LABEL[g]}</option>)}
                    </Select>
                  </Field>
                </ActionForm>
              ) : null}
            </CardBody>
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function TitlesView({
  kind, pending, recent, onlyOverdue, today, canWrite, toggleHref, form,
}: { kind: TitleKind; pending: TitleRow[]; recent: TitleRow[]; onlyOverdue: boolean; today: string; canWrite: boolean; toggleHref: string; form: React.ReactNode }) {
  const open = pending.filter((t) => t.kind === kind && (!onlyOverdue || t.overdue));
  const closed = recent.filter((t) => t.status === "paid" || t.status === "cancelled").slice(0, 20);
  const who = kind === "payable" ? "Fornecedor" : "Cliente";
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <div className="space-y-6">
        <Card>
          <CardHeader title={kind === "payable" ? "A pagar em aberto" : "A receber em aberto"}
            action={<Link href={toggleHref} className="text-xs text-gold hover:underline">{onlyOverdue ? "Mostrar todos" : "Só vencidos"}</Link>} />
          <CardBody>
            {open.length ? (
              <ul className="divide-y divide-border">
                {open.map((t) => (
                  <li key={t.id} className={cn("flex flex-wrap items-start justify-between gap-3 py-3 text-sm", t.overdue && "-mx-2 rounded-lg bg-danger-soft/40 px-2")}>
                    <span className="min-w-0">
                      <span className="font-medium">{t.description}</span>
                      {t.overdue ? <Badge tone="danger" className="ml-2">vencido</Badge> : null}
                      {t.status === "partial" ? <Badge tone="warning" className="ml-2">parcial</Badge> : null}
                      <span className="block text-xs text-muted">
                        {[t.counterparty_name && `${who}: ${t.counterparty_name}`, `vence ${fmtDate(t.due_date)}`, `competência ${fmtDate(t.competence_date)}`,
                          t.category_name, t.cost_center_name].filter(Boolean).join(" · ")}
                      </span>
                      {t.paid_cents ? <span className="block text-xs text-muted">Pago {formatCents(t.paid_cents)} de {formatCents(t.amount_cents)}</span> : null}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-2">
                      <span className={cn("tabular-nums font-medium", t.overdue && "text-danger")}>{formatCents(t.open_cents)}</span>
                      {canWrite ? <BizPaymentForm id={t.id} label={t.description} openCents={t.open_cents} today={today} kind={kind} /> : null}
                      {canWrite && t.paid_cents === 0 ? (
                        <CrmActionButton action={cancelTitleAction} fields={{ id: t.id }} variant="ghost" confirm={`Cancelar “${t.description}”? Ele sai da DRE.`}>Cancelar</CrmActionButton>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState icon={<Receipt />} title={onlyOverdue ? "Nenhum título vencido" : "Nada em aberto"}
                description={canWrite ? "Lance um título no formulário ao lado." : undefined} />
            )}
          </CardBody>
        </Card>
        {closed.length ? (
          <Card>
            <CardHeader title="Quitados e cancelados recentes" />
            <CardBody>
              <ul className="divide-y divide-border text-sm">
                {closed.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0">{t.description}<span className="block text-xs text-muted">{t.status === "paid" ? `pago em ${fmtDate(t.last_paid_on)}` : "cancelado"}</span></span>
                    <span className="flex items-center gap-2"><Badge tone={t.status === "paid" ? "success" : "neutral"}>{TITLE_STATUS_LABEL[t.status]}</Badge>
                      <span className="tabular-nums">{formatCents(t.amount_cents)}</span></span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
        ) : null}
      </div>
      {form ? <Card><CardHeader title="Lançar título" /><CardBody>{form}</CardBody></Card> : null}
    </div>
  );
}

function Statement({ st }: { st: Awaited<ReturnType<typeof dre>> }) {
  const line = (label: string, cents: number, opts: { strong?: boolean; negative?: boolean } = {}) => (
    <tr className={cn(opts.strong && "font-semibold")}>
      <th scope="row" className={cn("py-1.5 text-left font-normal", opts.strong && "font-semibold", opts.negative && "pl-4 text-muted")}>{label}</th>
      <td className={cn("py-1.5 text-right tabular-nums", opts.strong && cents < 0 && "text-danger")}>{opts.negative && cents ? `(${formatCents(cents)})` : formatCents(cents)}</td>
    </tr>
  );
  const empty = st.revenueCents === 0 && st.expenseCents === 0;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div>
        <table className="w-full text-sm">
          <caption className="sr-only">Demonstração do resultado</caption>
          <tbody className="divide-y divide-border">
            {line("Receita bruta", st.grossRevenueCents)}
            {line("Deduções e impostos", st.deductionsCents, { negative: true })}
            {line("Receita líquida", st.netRevenueCents, { strong: true })}
            {line("Custos", st.costsCents, { negative: true })}
            {line("Lucro bruto", st.grossProfitCents, { strong: true })}
            {line("Despesas operacionais", st.operatingExpensesCents, { negative: true })}
            {line("Resultado operacional", st.operatingResultCents, { strong: true })}
            {line("Receitas financeiras", st.financialIncomeCents)}
            {line("Despesas financeiras", st.financialExpensesCents, { negative: true })}
            {line("Resultado do período", st.netResultCents, { strong: true })}
          </tbody>
        </table>
        {empty ? <p className="mt-3 text-sm text-muted">Nenhum título neste mês e regime.</p> : null}
      </div>
      <div className="space-y-5">
        <div>
          <h3 className="mb-2 text-xs font-semibold text-muted">Por categoria</h3>
          <ul className="divide-y divide-border text-sm">
            {st.byCategory.map((c) => (
              <li key={`${c.kind}:${c.categoryId ?? ""}`} className="flex justify-between gap-3 py-1.5">
                <span>{c.name} <span className="text-xs text-muted">· {DRE_GROUP_LABEL[c.group]}</span></span>
                <span className={cn("tabular-nums", c.kind === "expense" && "text-muted")}>{c.kind === "expense" ? `(${formatCents(c.cents)})` : formatCents(c.cents)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="mb-2 text-xs font-semibold text-muted">Por centro de custo</h3>
          <table className="w-full text-sm">
            <caption className="sr-only">Resultado por centro de custo</caption>
            <thead className="text-xs text-muted"><tr><th scope="col" className="text-left font-medium">Centro</th><th scope="col" className="text-right font-medium">Receitas</th>
              <th scope="col" className="text-right font-medium">Despesas</th><th scope="col" className="text-right font-medium">Resultado</th></tr></thead>
            <tbody className="divide-y divide-border">
              {st.byCostCenter.map((c) => (
                <tr key={c.costCenterId ?? "none"}>
                  <th scope="row" className="py-1.5 text-left font-normal">{c.name}</th>
                  <td className="py-1.5 text-right tabular-nums">{formatCents(c.revenueCents)}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatCents(c.expenseCents)}</td>
                  <td className={cn("py-1.5 text-right tabular-nums", c.resultCents < 0 && "text-danger")}>{formatCents(c.resultCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function EmpresaFinanceiroPage(props: PageProps<"/app/empresa/financeiro">) {
  return (
    <>
      <PageHeader title="Financeiro da empresa" description="Contas a pagar e a receber, centros de custo e DRE gerencial por competência ou caixa." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content searchParams={props.searchParams} /></Suspense>
    </>
  );
}
