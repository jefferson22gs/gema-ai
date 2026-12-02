"use client";

import Link from "next/link";
import { useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { answerHelp, type HelpAnswer } from "@/lib/admin/help";
import { startTour } from "./tour";

const EXAMPLES = ["Como configuro o WhatsApp?", "Como libero uma cortesia?", "Por que o webhook foi rejeitado?", "Onde altero a landing page?", "Como sei quanto estou gastando com Gemini?"];

/** Ajuda administrativa local: responde a partir da documentação do painel; nunca executa nada nem lê dados de clientes. */
export function HelpAssistant() {
  const [q, setQ] = useState("");
  const [a, setA] = useState<HelpAnswer | null | undefined>(undefined);
  const ask = (text: string) => { setQ(text); setA(answerHelp(text)); };
  return (
    <div className="space-y-3">
      <form onSubmit={(e) => { e.preventDefault(); ask(q); }} className="flex gap-2">
        <label htmlFor="help-q" className="sr-only">Pergunta</label>
        <input id="help-q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder="Pergunte como fazer algo no painel" className="h-10 flex-1 rounded-lg border border-border bg-bg px-3 text-sm" />
        <button type="submit" className="inline-flex h-10 items-center gap-2 rounded-lg bg-gold px-3 text-sm font-medium text-on-gold"><MessageCircleQuestion className="size-4" />Perguntar</button>
      </form>
      <div className="flex flex-wrap gap-1.5">{EXAMPLES.map((e) => <button key={e} type="button" onClick={() => ask(e)} className="rounded-full border border-border px-2.5 py-1 text-xs text-muted hover:text-fg">{e}</button>)}</div>
      <div aria-live="polite">
        {a === null ? <p className="text-sm text-muted">Não encontrei essa resposta. Tente outras palavras ou use a busca (Ctrl+K).</p> : null}
        {a ? (
          <div className="rounded-xl border border-border p-4 text-sm">
            <p>{a.answer}</p>
            {a.external ? <p className="mt-2 text-xs text-warning">Depende de algo externo: {a.external}</p> : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <Link href={a.href} className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-xs text-muted hover:text-fg">Abrir a tela</Link>
              {a.tour ? <button type="button" onClick={() => startTour(a.tour!)} className="inline-flex h-8 items-center rounded-lg bg-gold px-3 text-xs font-medium text-on-gold">Ver tour</button> : null}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
