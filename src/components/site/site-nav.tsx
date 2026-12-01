"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { SITE_NAV } from "./nav-links";



/** Menu mobile: botão com aria-expanded, fecha com Esc e devolve o foco ao botão. */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <div className="lg:hidden">
      <button ref={button} type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}
        className="inline-flex size-10 items-center justify-center rounded-lg text-fg hover:bg-surface-2" aria-label={open ? "Fechar menu" : "Abrir menu"}>
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      {open ? (
        <nav id={id} aria-label="Principal (mobile)" className="absolute inset-x-0 top-full border-b border-border bg-bg px-4 pb-5 pt-2 shadow-card">
          <ul className="grid gap-1">
            {SITE_NAV.map((n) => (
              <li key={n.href}><Link href={n.href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 text-base text-fg hover:bg-surface-2">{n.label}</Link></li>
            ))}
            <li><Link href="/demo" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 text-base text-fg hover:bg-surface-2">Demonstração</Link></li>
            <li><Link href="/entrar" onClick={() => setOpen(false)} className="block rounded-lg px-3 py-3 text-base text-fg hover:bg-surface-2">Entrar</Link></li>
          </ul>
        </nav>
      ) : null}
    </div>
  );
}
