import Link from "next/link";
import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/** Peças visuais do Control Center (servidor). Status nunca depende só da cor: sempre há texto. */
export function Kpi({ label, value, hint, help, tone, tour }: { label: string; value: ReactNode; hint?: ReactNode; help: string; tone?: "danger" | "warning" | "success"; tour?: string }) {
  return (
    <div data-tour={tour} className="rounded-xl border border-border bg-surface p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted">{label}</p>
        <span className="group relative">
          <button type="button" className="-m-1 grid size-6 place-items-center rounded text-subtle hover:text-fg" aria-label={`Como é calculado: ${label}`}>
            <Info className="size-3.5" aria-hidden />
          </button>
          <span role="tooltip" className="pointer-events-none absolute right-0 top-7 z-20 hidden w-64 rounded-lg border border-border bg-bg-elevated p-3 text-xs font-normal text-muted shadow-card group-focus-within:block group-hover:block">{help}</span>
        </span>
      </div>
      <p className={cn("mt-2 text-2xl font-semibold tabular-nums tracking-tight", tone === "danger" && "text-danger", tone === "warning" && "text-warning", tone === "success" && "text-success")}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-subtle">{hint}</p> : null}
    </div>
  );
}

export const NoData = () => <span className="text-base font-medium text-subtle">sem dados</span>;

export function Section({ title, description, action, children, tour, id }: { title: string; description?: string; action?: ReactNode; children: ReactNode; tour?: string; id?: string }) {
  return (
    <section id={id} data-tour={tour} className="rounded-2xl border border-border bg-surface">
      <header className="flex flex-col gap-2 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-fg">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
        </div>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

const STATE_STYLE = {
  ok: ["bg-success-soft text-success", "Operacional"],
  degraded: ["bg-warning-soft text-warning", "Degradado"],
  down: ["bg-danger-soft text-danger", "Erro"],
  not_configured: ["bg-surface-2 text-muted", "Não configurado"],
  sandbox: ["bg-gold-soft text-gold", "Sandbox"],
  validation: ["bg-gold-soft text-gold", "Em homologação"],
  unknown: ["bg-surface-2 text-muted", "Verificação indisponível"],
} as const;
export type ServiceState = keyof typeof STATE_STYLE;

export function StateBadge({ state, label }: { state: ServiceState; label?: string }) {
  const [cls, text] = STATE_STYLE[state];
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium", cls)}><span aria-hidden className="size-1.5 rounded-full bg-current" />{label ?? text}</span>;
}

export function TabNav({ tabs, current, base, tour }: { tabs: [string, string][]; current: string; base: string; tour?: string }) {
  return (
    <nav aria-label="Seções" data-tour={tour} className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface p-1">
      {tabs.map(([k, label]) => (
        <Link key={k} href={`${base}?aba=${k}`} aria-current={current === k ? "page" : undefined}
          className={cn("shrink-0 rounded-lg px-3 py-1.5 text-sm", current === k ? "bg-gold-soft font-medium text-fg" : "text-muted hover:text-fg")}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Barras horizontais simples e acessíveis (tabela oculta para leitores de tela). */
export function MiniBars({ rows, format = (n) => n.toLocaleString("pt-BR"), label }: { rows: { label: string; value: number }[]; format?: (n: number) => string; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure>
      <figcaption className="sr-only">{label}</figcaption>
      <ul className="space-y-2" aria-hidden>
        {rows.map((r) => (
          <li key={r.label} className="grid grid-cols-[72px_1fr_auto] items-center gap-3 text-xs">
            <span className="text-muted">{r.label}</span>
            <span className="h-2 overflow-hidden rounded-full bg-surface-2"><span className="block h-full rounded-full bg-gold" style={{ width: `${(r.value / max) * 100}%` }} /></span>
            <span className="tabular-nums text-fg">{format(r.value)}</span>
          </li>
        ))}
      </ul>
      <table className="sr-only"><caption>{label}</caption><tbody>{rows.map((r) => <tr key={r.label}><th>{r.label}</th><td>{format(r.value)}</td></tr>)}</tbody></table>
    </figure>
  );
}

export function EmptyHint({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center">
      <p className="text-sm font-medium text-fg">{title}</p>
      <div className="mx-auto mt-1 max-w-md text-sm text-muted">{children}</div>
    </div>
  );
}

/** Situação comercial da conta → badge (texto sempre presente). */
export const STATUS_VIEW: Record<string, [ServiceState, string]> = {
  ativo: ["ok", "Ativo"], teste: ["validation", "Em teste"], teste_expirado: ["degraded", "Teste expirado"], cortesia: ["sandbox", "Cortesia"],
  inadimplente: ["degraded", "Inadimplente"], cancelado: ["unknown", "Cancelado"], suspenso: ["down", "Suspenso"], sem_assinatura: ["unknown", "Sem assinatura"],
};

