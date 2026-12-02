"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Compass, GraduationCap, PlayCircle } from "lucide-react";
import { welcomeSeenAction } from "@/app/super-admin/academy/actions";
import { startTour } from "./tour";

/** Boas-vindas no primeiro acesso ao Control Center. Fecha sem obrigar o tour; registra que foi visto. */
export function WelcomeDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(true);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); }, [open]);
  const close = (then?: () => void) => {
    void welcomeSeenAction().catch(() => {});
    ref.current?.close();
    setOpen(false);
    then?.();
  };
  if (!open) return null;
  return (
    <dialog ref={ref} aria-labelledby="welcome-title" onCancel={(e) => { e.preventDefault(); close(); }}
      className="m-auto w-[min(560px,calc(100vw-32px))] rounded-2xl border border-border bg-bg-elevated p-0 text-fg shadow-card backdrop:bg-black/60">
      <div className="border-b border-border bg-[linear-gradient(135deg,var(--surface),var(--bg-elevated))] px-6 py-6">
        <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gold">Owner Control Center</p>
        <h2 id="welcome-title" className="mt-2 text-2xl font-semibold tracking-tight">Bem-vindo à sua central de comando.</h2>
        <p className="mt-2 text-sm text-muted">Conheça as ferramentas que ajudarão você a administrar clientes, assinaturas, inteligência artificial, integrações e toda a operação do App Assessor.</p>
      </div>
      <div className="grid gap-2 p-4 sm:grid-cols-3">
        <button type="button" autoFocus onClick={() => close(() => startTour("inicial"))} className="flex flex-col items-start gap-2 rounded-xl border border-gold/50 bg-gold-soft p-4 text-left text-sm hover:border-gold">
          <PlayCircle className="size-5 text-gold" aria-hidden /><span className="font-medium">Iniciar tour completo</span><span className="text-xs text-muted">18 passos, pode pausar quando quiser.</span>
        </button>
        <button type="button" onClick={() => close()} className="flex flex-col items-start gap-2 rounded-xl border border-border p-4 text-left text-sm hover:bg-surface-2">
          <Compass className="size-5 text-muted" aria-hidden /><span className="font-medium">Explorar sozinho</span><span className="text-xs text-muted">O ícone ? no topo abre o tour de cada tela.</span>
        </button>
        <Link href="/super-admin/academy" onClick={() => close()} className="flex flex-col items-start gap-2 rounded-xl border border-border p-4 text-left text-sm hover:bg-surface-2">
          <GraduationCap className="size-5 text-muted" aria-hidden /><span className="font-medium">Ver central de treinamento</span><span className="text-xs text-muted">Trilhas e checklist para vender.</span>
        </Link>
      </div>
    </dialog>
  );
}
