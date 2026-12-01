"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Prévia ILUSTRATIVA de conversa (sem rede, sem IA, sem gravação). Cada resposta descreve só o que as ferramentas
 * reais fazem; nada aqui afirma que o canal de produção do WhatsApp está ativo.
 */
const SCENES = [
  {
    id: "financas", label: "Finanças",
    ask: "Gastei R$ 120 no mercado e R$ 80 de combustível.",
    reply: "Registrei os dois lançamentos: Mercado R$ 120,00 (Alimentação) e Combustível R$ 80,00 (Combustível). Total: R$ 200,00.",
    card: { title: "2 despesas registradas", lines: ["Alimentação · R$ 120,00", "Combustível · R$ 80,00"] },
  },
  {
    id: "agenda", label: "Agenda",
    ask: "Marca reunião com o fornecedor amanhã às 10h.",
    reply: "Há um conflito com \"Dentista\" às 10h30. Quer manter mesmo assim? Nada foi criado ainda.",
    card: { title: "Conflito detectado", lines: ["Reunião · amanhã 10:00", "Dentista · amanhã 10:30"] },
  },
  {
    id: "tarefas", label: "Tarefas",
    ask: "Me lembra de ligar para o contador amanhã às 9h.",
    reply: "Lembrete criado para amanhã às 9h, no seu fuso horário.",
    card: { title: "Lembrete", lines: ["Ligar para o contador", "amanhã · 09:00"] },
  },
  {
    id: "planejamento", label: "Planejamento",
    ask: "Posso parcelar um notebook de R$ 3.000 em 10 vezes?",
    reply: "Calculei pelas suas faturas: cabe no limite, e o menor saldo previsto do mês segue positivo. É uma projeção, não um valor realizado.",
    card: { title: "Simulação", lines: ["10 × R$ 300,00", "Limite: cabe · projeção"] },
  },
  {
    id: "sensivel", label: "Ação sensível",
    ask: "Salva o contato do novo fornecedor.",
    reply: "Esta é uma operação sensível. Para sua segurança, aprove no app: o link vale 15 minutos e só funciona com o seu login.",
    card: { title: "Aguardando aprovação no app", lines: ["Responder \"sim\" aqui não executa", "Uso único · 15 min"] },
  },
] as const;

export function WhatsAppPreview() {
  const [active, setActive] = useState<(typeof SCENES)[number]["id"]>("financas");
  const base = useId();
  const scene = SCENES.find((s) => s.id === active)!;
  return (
    <div className="wa-preview">
      <div role="tablist" aria-label="Exemplos de conversa" className="flex flex-wrap gap-2">
        {SCENES.map((s) => (
          <button
            key={s.id} type="button" role="tab" id={`${base}-${s.id}`} aria-selected={active === s.id} aria-controls={`${base}-panel`}
            onClick={() => setActive(s.id)}
            className={cn("rounded-full border px-3.5 py-1.5 text-sm transition-colors", active === s.id ? "border-[#86efac] bg-[#86efac] text-[#0b1f4b]" : "border-white/30 text-white hover:border-white/70")}
          >{s.label}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${scene.id}`} className="mt-5 rounded-[28px] border border-[#d9e2f2] bg-[#eef3fb] p-4 sm:p-5">
        <p className="mb-3 text-center text-[11px] font-medium uppercase tracking-[0.18em] text-[#5a6b8c]">Demonstração ilustrativa · nenhuma mensagem é enviada</p>
        <div key={scene.id} className="space-y-3 wa-enter">
          <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-[#2563ff] px-4 py-2.5 text-[15px] text-white">{scene.ask}</p>
          <div className="max-w-[90%] rounded-2xl rounded-bl-md bg-white px-4 py-3 text-[15px] text-[#10213f] shadow-[0_1px_2px_rgb(11_31_75/0.08)]">
            <p className="mb-1 text-xs font-semibold text-[#1f56e8]">App Assessor</p>
            {scene.reply}
          </div>
          <div className="max-w-[90%] rounded-2xl border border-[#d9e2f2] bg-white px-4 py-3">
            <p className="text-sm font-semibold text-[#10213f]">{scene.card.title}</p>
            <ul className="mt-1 space-y-0.5 text-sm text-[#4a5a7a]">{scene.card.lines.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        </div>
      </div>
    </div>
  );
}
