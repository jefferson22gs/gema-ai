import { z } from "zod";
import type { Database, Queryable } from "@/lib/db/types";
import { validCpf, validCnpj } from "@/lib/tax-id";
import { DomainError, type ServiceDeps } from "../context";
import { AsaasClient, safeAsaasUrl, type AsaasEvent } from "../payments/asaas";
import { paymentProvider } from "../payments/provider";
import { billingProvider } from "../billing/provider";

export interface PaymentOperation {
  id: string; workspace_id: string; owner_id: string | null; kind: "charge" | "subscription" | "change_plan";
  title_id: string | null; plan_id: string | null; amount_cents: number; method: "PIX" | "BOLETO"; due_date: string;
  status: string; checkout_url: string | null; bank_slip_url: string | null; pix_payload: string | null; last_error: string | null;
}
interface InternalOperation extends PaymentOperation {
  customer_name: string; customer_tax_id: string | null; provider_customer_id: string | null;
  provider_payment_id: string | null; provider_subscription_id: string | null;
}
export async function listPaymentOperations({ q, ctx }: ServiceDeps) {
  return q.query<PaymentOperation>(`select id,workspace_id,owner_id,kind,title_id,plan_id,amount_cents,method,
    to_char(due_date,'YYYY-MM-DD') as due_date,status,checkout_url,bank_slip_url,pix_payload,last_error
    from payment_operations where workspace_id=$1 and owner_id=$2 order by created_at desc limit 100`, [ctx.workspaceId, ctx.userId]);
}
const requestSchema = z.object({ kind: z.enum(["charge", "subscription", "change_plan"]), titleId: z.uuid().nullable().default(null),
  planId: z.string().max(40).nullable().default(null), method: z.enum(["PIX", "BOLETO"]).default("BOLETO"),
  name: z.string().max(160).default(""), taxId: z.string().max(18).default(""), confirmed: z.literal(true) });
export async function requestPaymentOperation(deps: ServiceDeps, raw: unknown, configured?: boolean): Promise<string> {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError("invalid", "Confira os dados e confirme explicitamente a operação.");
  const i = parsed.data;
  const available = configured ?? (i.kind === "charge" ? paymentProvider(deps.ctx.workspaceId).name !== "none" : billingProvider().name === "asaas");
  if (!available) throw new DomainError("not_configured", "Não configurado. Nenhum pagamento foi processado.");
  const tax = i.taxId.replace(/\D/g, "");
  if (i.kind === "subscription" && !validCpf(tax) && !validCnpj(tax)) throw new DomainError("invalid", "CPF/CNPJ inválido.");
  try {
    const [row] = await deps.q.query<{ id: string }>("select public.request_payment_operation($1,$2,$3,$4,$5,$6,$7,$8) as id",
      [deps.ctx.workspaceId, i.kind, i.titleId, i.planId, i.method, i.name, tax, i.confirmed]);
    return row.id;
  } catch (e) {
    const m = e instanceof Error ? e.message : "";
    if (/Sem permissão|Somente o titular/.test(m)) throw new DomainError("forbidden", "Sem permissão para esta operação.");
    if (/Título|Plano|Assinatura|pendente|Confirmação|Pagador|Forma/.test(m)) throw new DomainError("invalid", m);
    throw e;
  }
}

/** A reserva é COMMITADA antes da rede. Falha/timeout fica em review, nunca repete POST às cegas. */
export async function executePaymentOperation(db: Database, workspaceId: string, operationId: string, client: AsaasClient, returnUrl: string) {
  const op = await db.asService(async q => {
    // Revalidar titular/membership imediatamente antes de reservar o envio.
    const [authorized] = await q.query<{ ok: boolean }>(`select exists(select 1 from payment_operations o
      join workspace_members m on m.workspace_id=o.workspace_id and m.user_id=o.owner_id
      join workspaces w on w.id=o.workspace_id and w.deleted_at is null
      where o.workspace_id=$1 and o.id=$2 and (case when o.kind='charge' then m.role in ('owner','admin','finance') else m.role='owner' end)) as ok`, [workspaceId, operationId]);
    if (!authorized?.ok) {
      await q.query("update payment_operations set status='review',last_error='Titular sem acesso. Operação suspensa.' where workspace_id=$1 and id=$2 and status='queued'", [workspaceId, operationId]);
      return undefined;
    }
    const [r] = await q.query<InternalOperation>(`update payment_operations set status='dispatching' where workspace_id=$1 and id=$2 and status='queued'
      returning *,to_char(due_date,'YYYY-MM-DD') as due_date`, [workspaceId, operationId]);
    return r;
  });
  if (!op) return;
  const patch = (sql: string, args: unknown[]) => db.asService(q => q.query(`update payment_operations set ${sql} where workspace_id=$1 and id=$2`, [workspaceId, operationId, ...args]));
  try {
    if (op.kind === "charge") {
      const [valid] = await db.asService(q => q.query<{ ok: boolean }>(`select exists(select 1 from biz_titles
        where workspace_id=$1 and id=$2 and kind='receivable' and status in ('open','partial')
        and amount_cents-paid_cents=$3 and due_date=$4::date) as ok`, [workspaceId, op.title_id, op.amount_cents, op.due_date]));
      if (!valid?.ok) throw new Error("Título alterado após confirmação.");
    }
    if (op.kind === "change_plan") {
      const [sub] = await db.asService(q => q.query<{ provider_subscription_id: string }>("select provider_subscription_id from subscriptions where workspace_id=$1 and provider='asaas'", [workspaceId]));
      if (!sub?.provider_subscription_id) throw new Error("Assinatura não encontrada.");
      await client.changeSubscription(sub.provider_subscription_id, Number(op.amount_cents));
      // Plano só muda ao receber pagamento com o NOVO valor. Não atualiza cobranças pendentes, sem pró-rata.
      await patch("status='pending',provider_subscription_id=$3", [sub.provider_subscription_id]);
      return;
    }
    const tax = op.customer_tax_id ?? "";
    if (!validCpf(tax) && !validCnpj(tax)) throw new Error("Cliente sem CPF/CNPJ válido.");
    const reference = `${workspaceId}:${operationId}`;
    const [existingCustomer] = op.kind === "charge" ? await db.asService(q => q.query<{ id: string }>(`select p.provider_customer_id as id
      from payment_operations p join biz_titles t on t.id=p.title_id and t.workspace_id=p.workspace_id
      join biz_titles current_title on current_title.workspace_id=p.workspace_id and current_title.id=$2
      join crm_accounts a on a.workspace_id=p.workspace_id and a.id=t.crm_account_id
      where p.workspace_id=$1 and p.kind='charge' and p.provider_customer_id is not null
        and t.crm_account_id=current_title.crm_account_id and a.tax_id=$3 order by p.created_at limit 1`, [workspaceId, op.title_id, tax])) : [];
    const customer = existingCustomer ?? await client.createCustomer({ name: op.customer_name, cpfCnpj: tax, externalReference: reference });
    await patch("provider_customer_id=$3,customer_tax_id=null", [customer.id]);
    if (op.kind === "charge") {
      const payment = await client.createPayment({ customer: customer.id, cents: Number(op.amount_cents), dueDate: op.due_date, method: op.method, reference, description: "Cobrança de título a receber" });
      if (payment.value !== Number(op.amount_cents) || payment.customer !== customer.id) throw new Error("Resposta de cobrança incompatível.");
      await patch("provider_payment_id=$3,status='pending',checkout_url=$4,bank_slip_url=$5", [payment.id, safeAsaasUrl(payment.invoiceUrl), safeAsaasUrl(payment.bankSlipUrl)]);
      if (op.method === "PIX") {
        const pix = await client.pixQrCode(payment.id);
        await patch("pix_payload=$3", [pix.payload]);
      }
    } else {
      const sub = await client.createSubscription({ customer: customer.id, cents: Number(op.amount_cents), dueDate: op.due_date, reference, returnUrl });
      await db.asService(async q => {
        await q.query("update payment_operations set provider_subscription_id=$3,status='pending' where workspace_id=$1 and id=$2", [workspaceId, operationId, sub.id]);
        await q.query("update subscriptions set provider='asaas',provider_subscription_id=$2 where workspace_id=$1 and provider_subscription_id is null", [workspaceId, sub.id]);
      });
      const payments = await client.subscriptionPayments(sub.id);
      await patch("checkout_url=$3", [safeAsaasUrl(payments[0]?.invoiceUrl)]);
    }
  } catch {
    await patch("status='review',last_error=$3", ["Resultado incerto. Conciliação manual necessária; não repita a cobrança."]);
  }
}

/** Dedupe + baixa + marcação na MESMA transação. Nunca usa workspace/valor/plano enviados pelo navegador. */
export async function applyAsaasEvent(db: Database, workspaceId: string, scope: "billing" | "payments", event: AsaasEvent): Promise<string> {
  return db.asService(async q => {
    const payment = event.payment;
    if (!["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED", "PAYMENT_OVERDUE", "PAYMENT_REFUNDED", "PAYMENT_PARTIALLY_REFUNDED", "PAYMENT_DELETED", "PAYMENT_BANK_SLIP_CANCELLED", "SUBSCRIPTION_DELETED", "SUBSCRIPTION_INACTIVATED"].includes(event.event)) return "ignored";
    const remoteId = scope === "payments" ? payment?.id : payment?.subscription ?? event.subscription?.id;
    if (!remoteId) return "ignored";
    const rows = await q.query<InternalOperation>(`select *,to_char(due_date,'YYYY-MM-DD') as due_date from payment_operations
      where workspace_id=$1 and ${scope === "payments" ? "provider_payment_id=$2 and kind='charge'" : "provider_subscription_id=$2 and kind in ('subscription','change_plan')"}
      order by created_at desc for update`, [workspaceId, remoteId]);
    if (!rows.length) throw new Error("Vínculo ainda indisponível; reentregar evento.");
    const op = rows[0];
    const provider = `asaas:${scope}:${workspaceId}`;
    const inserted = await q.query(`insert into billing_events(provider,provider_event_id,workspace_id,event_type,payload)
      values($1,$2,$3,$4,$5) on conflict(provider,provider_event_id) do nothing returning id`,
      [provider, event.id, workspaceId, event.event, JSON.stringify({ paymentId: payment?.id, subscriptionId: remoteId })]);
    if (!inserted.length) return "duplicate";
    const paid = ["PAYMENT_CONFIRMED", "PAYMENT_RECEIVED"].includes(event.event);
    const refund = event.event === "PAYMENT_REFUNDED";
    if (scope === "payments") {
      if (!payment || payment.customer !== op.provider_customer_id || payment.value !== Number(op.amount_cents) || payment.billingType !== op.method) throw new Error("Pagamento incompatível com título.");
      if (paid && !["paid", "refunded", "cancelled"].includes(op.status)) {
        const date = payment.paymentDate ?? payment.confirmedDate;
        if (!date) throw new Error("Data do pagamento ausente.");
        await q.query("select public.biz_register_payment($1::uuid,$2::uuid,$3::bigint,$4::date,$5::text,$6::text,$7::text)",
          [workspaceId, op.title_id, Number(op.amount_cents), date, op.method.toLowerCase(), "Asaas", `asaas:${payment.id}`]);
        await setStatus(q, workspaceId, op.id, "paid");
      } else if (refund) {
        // Estorno total; parcial exige conciliação. Histórico da baixa é preservado.
        await q.query("select id from biz_titles where workspace_id=$1 and id=$2 for update", [workspaceId, op.title_id]);
        await q.query("update biz_title_payments set reversed_at=coalesce(reversed_at,now()) where workspace_id=$1 and title_id=$2 and idempotency_key=$3", [workspaceId, op.title_id, `asaas:${payment.id}`]);
        await q.query("select app.biz_refresh_title($1)", [op.title_id]);
        await setStatus(q, workspaceId, op.id, "refunded");
      } else if (event.event === "PAYMENT_OVERDUE" && ["pending", "review"].includes(op.status)) await setStatus(q, workspaceId, op.id, "overdue");
      else if (event.event === "PAYMENT_PARTIALLY_REFUNDED") await setStatus(q, workspaceId, op.id, "review");
      else if (["PAYMENT_DELETED", "PAYMENT_BANK_SLIP_CANCELLED"].includes(event.event) && ["pending", "overdue", "review"].includes(op.status)) await setStatus(q, workspaceId, op.id, "cancelled");
    } else {
      const base = rows.find(r => r.kind === "subscription");
      if (payment && base && payment.customer !== base.provider_customer_id) throw new Error("Pagador incompatível.");
      if (paid && payment && op.status !== "cancelled" && op.status !== "refunded") {
        const match = rows.find(r => Number(r.amount_cents) === payment.value);
        if (!match) throw new Error("Valor da assinatura incompatível.");
        // Recusas de eventos antigos: vencimento inferior ao último ciclo processado não altera plano/status.
        const [sub] = await q.query<{ asaas_last_paid_on: string | null }>("select asaas_last_paid_on from subscriptions where workspace_id=$1 for update", [workspaceId]);
        const due = payment.dueDate;
        if (!sub?.asaas_last_paid_on || due > sub.asaas_last_paid_on) {
          await q.query(`update subscriptions set provider='asaas',provider_subscription_id=$2,plan_id=$3,status='active',grace_until=null,
            asaas_last_paid_on=$4::date,current_period_end=$4::date+interval '1 month' where workspace_id=$1`, [workspaceId, remoteId, match.plan_id, due]);
          await setStatus(q, workspaceId, match.id, "paid");
        }
      } else if (event.event === "PAYMENT_OVERDUE" && payment) {
        await q.query(`update subscriptions set status='past_due',grace_until=coalesce(grace_until,now()+interval '7 days') where workspace_id=$1
          and provider_subscription_id=$2 and (asaas_last_paid_on is null or asaas_last_paid_on<$3::date)`, [workspaceId, remoteId, payment.dueDate]);
      } else if (["SUBSCRIPTION_DELETED", "SUBSCRIPTION_INACTIVATED"].includes(event.event) || refund) {
        await q.query("update subscriptions set status='cancelled' where workspace_id=$1 and provider_subscription_id=$2", [workspaceId, remoteId]);
        await setStatus(q, workspaceId, op.id, refund ? "refunded" : "cancelled");
      }
    }
    await q.query("update billing_events set processed_at=now() where workspace_id=$1 and provider=$2 and provider_event_id=$3", [workspaceId, provider, event.id]);
    return "applied";
  });
}
function setStatus(q: Queryable, ws: string, id: string, status: string) {
  return q.query("update payment_operations set status=$3,last_event_at=now() where workspace_id=$1 and id=$2", [ws, id, status]);
}

/** Só notificações no painel do titular, nunca telefone/e-mail do cliente. Janela -3, 0, +3 dias. */
export async function generateCollectionReminders(q: Queryable, workspaceId: string, now: Date) {
  return q.query(`insert into notification_outbox(workspace_id,user_id,kind,title,body,channels,dedupe_key,data)
    select o.workspace_id,o.owner_id,'payment.reminder','Acompanhe sua cobrança',
      case when t.due_date>d.today then 'Título vence em breve.' when t.due_date=d.today then 'Título vence hoje.' else 'Título está vencido.' end,
      '{dashboard}','charge:'||o.id||':'||t.due_date||':'||(t.due_date-d.today),jsonb_build_object('href','/app/cobrancas')
    from payment_operations o join biz_titles t on t.id=o.title_id and t.workspace_id=o.workspace_id
    join workspaces w on w.id=o.workspace_id
    join workspace_members m on m.workspace_id=o.workspace_id and m.user_id=o.owner_id
    cross join lateral (select ($2::timestamptz at time zone w.timezone)::date as today) d
    where o.workspace_id=$1 and o.kind='charge' and o.status in ('pending','overdue') and t.status in ('open','partial')
      and m.role in ('owner','admin','finance') and t.due_date-d.today in (3,0,-3)
    on conflict(user_id,dedupe_key) do nothing returning id`, [workspaceId, now]);
}
