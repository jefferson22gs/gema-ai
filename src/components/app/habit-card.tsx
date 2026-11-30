"use client";

import { useActionState } from "react";
import { Archive, Check, Flame } from "lucide-react";
import { archiveHabitAction, toggleHabitAction } from "@/app/app/habitos/actions";
import { Alert, Button } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export interface HabitCardData {
  id: string;
  name: string;
  frequency: "daily" | "weekly";
  canEdit: boolean;
  current: number;
  best: number;
  doneToday: boolean;
  periodCount: number;
  periodTarget: number;
  last30Rate: number;
  recent: { date: string; done: boolean }[];
}

const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "narrow", day: "2-digit", timeZone: "UTC" });

export function HabitCard({ h }: { h: HabitCardData }) {
  const [state, toggle, pending] = useActionState(toggleHabitAction, {});
  const [as, archive] = useActionState(archiveHabitAction, {});
  const unit = h.frequency === "daily" ? (h.current === 1 ? "dia" : "dias") : h.current === 1 ? "semana" : "semanas";
  return (
    <article className="rounded-xl border border-border bg-surface p-4" aria-label={h.name}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words font-medium">{h.name}</h3>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="flex items-center gap-1"><Flame className={cn("size-3.5", h.current ? "text-gold" : "text-subtle")} aria-hidden />{h.current} {unit} seguidos</span>
            <span>recorde {h.best}</span>
            {h.frequency === "weekly" ? <span>esta semana {h.periodCount}/{h.periodTarget}</span> : null}
            <span>{h.last30Rate}% nos últimos 30 dias</span>
          </p>
        </div>
        {h.canEdit ? (
          <form action={toggle}>
            <input type="hidden" name="id" value={h.id} />
            <input type="hidden" name="done" value={String(!h.doneToday)} />
            <Button size="sm" variant={h.doneToday ? "secondary" : "primary"} disabled={pending} aria-pressed={h.doneToday}>
              <Check />{h.doneToday ? "Feito hoje" : "Marcar hoje"}
            </Button>
          </form>
        ) : null}
      </div>
      <ol className="mt-3 flex gap-1" aria-label="Últimos 14 dias">
        {h.recent.map((d) => (
          <li key={d.date} className="flex-1">
            {h.canEdit ? (
              <form action={toggle}>
                <input type="hidden" name="id" value={h.id} />
                <input type="hidden" name="date" value={d.date} />
                <input type="hidden" name="done" value={String(!d.done)} />
                <button aria-label={`${short(d.date)}: ${d.done ? "feito (clique para desfazer)" : "não feito (clique para marcar)"}`} aria-pressed={d.done}
                  className={cn("h-6 w-full rounded", d.done ? "bg-gold" : "bg-surface-2 hover:bg-border")} />
              </form>
            ) : <span className={cn("block h-6 rounded", d.done ? "bg-gold" : "bg-surface-2")} title={short(d.date)} />}
          </li>
        ))}
      </ol>
      <div aria-live="polite">{state.error ? <Alert tone="danger">{state.error}</Alert> : null}{as.error ? <Alert tone="danger">{as.error}</Alert> : null}</div>
      {h.canEdit ? (
        <form action={archive} className="mt-2 text-right">
          <input type="hidden" name="id" value={h.id} />
          <button className="inline-flex items-center gap-1 text-xs text-subtle hover:text-danger"><Archive className="size-3.5" />Arquivar</button>
        </form>
      ) : null}
    </article>
  );
}
