import { ActionForm } from "@/components/app/action-form";
import { Field, Input } from "@/components/ui/primitives";
import { formatCents } from "@/lib/money";
import { formatDigitableLine } from "@/server/finance/boleto";
import type { BillSuggestionRow } from "@/server/services/gmail-bills";
import { confirmBillSuggestionAction, dismissBillSuggestionAction, scanGmailBillsAction } from "@/app/app/integracoes/actions";

const brDate = (iso: string) => iso.split("-").reverse().join("/");

/** MAIL-01: boletos encontrados no Gmail aguardando decisão do titular (nada é lançado nem pago sozinho). */
export function GmailBillSuggestions({ suggestions }: { suggestions: BillSuggestionRow[] }) {
  return (
    <div className="space-y-3">
      <ActionForm action={scanGmailBillsAction} submitLabel="Procurar boletos nos e-mails recentes" resetOnSuccess={false} className="space-y-2">
        <p className="text-xs text-muted">Lemos só e-mails dos últimos 30 dias com termos de cobrança e guardamos apenas assunto, remetente, linha digitável, valor e vencimento — nunca o texto do e-mail.</p>
      </ActionForm>
      {suggestions.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm" aria-label="Boletos sugeridos">
          {suggestions.map((s) => (
            <li key={s.id} className="space-y-2 p-3">
              <p className="font-medium">{s.subject ?? "(sem assunto)"}</p>
              <p className="text-xs text-subtle">{s.sender ?? "remetente desconhecido"}{s.email_date ? ` · ${brDate(s.email_date)}` : ""}</p>
              <p className="break-all font-mono text-xs">{formatDigitableLine(s.digitable_line)}</p>
              <p className="text-xs text-muted">
                {s.amount_cents ? formatCents(s.amount_cents) : "Valor não identificado"} · {s.due_on ? `vence ${brDate(s.due_on)}` : "vencimento não identificado"}
              </p>
              <details className="text-xs">
                <summary className="cursor-pointer text-fg">Confirmar como conta a pagar</summary>
                <ActionForm action={confirmBillSuggestionAction} submitLabel="Registrar conta pendente" className="mt-2 space-y-2">
                  <input type="hidden" name="id" value={s.id} />
                  <Field label="Descrição" htmlFor={`desc-${s.id}`}><Input id={`desc-${s.id}`} name="description" defaultValue={`Boleto: ${s.subject ?? s.sender ?? "e-mail"}`.slice(0, 200)} maxLength={200} /></Field>
                  <Field label="Valor (R$)" htmlFor={`amount-${s.id}`}><Input id={`amount-${s.id}`} name="amount" inputMode="decimal" defaultValue={s.amount_cents ? (s.amount_cents / 100).toFixed(2).replace(".", ",") : ""} required={!s.amount_cents} /></Field>
                  <Field label="Vencimento" htmlFor={`due-${s.id}`}><Input id={`due-${s.id}`} name="due_on" type="date" defaultValue={s.due_on ?? ""} required={!s.due_on} /></Field>
                  <p className="text-[11px] text-subtle">Confira os dados com o boleto original. O App Assessor não paga contas.</p>
                </ActionForm>
              </details>
              <form action={dismissBillSuggestionAction}>
                <input type="hidden" name="id" value={s.id} />
                <button className="text-xs text-subtle hover:text-danger">Não é meu / descartar</button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-subtle">Nenhum boleto aguardando sua revisão.</p>
      )}
    </div>
  );
}
