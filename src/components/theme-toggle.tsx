"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

type Pref = "dark" | "light" | "system";
const KEY = "gema-theme";
const ORDER: Pref[] = ["dark", "light", "system"];
const LABEL: Record<Pref, string> = { dark: "escuro", light: "claro", system: "do sistema" };

function readPref(): Pref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "system" ? v : "dark";
  } catch {
    return "dark";
  }
}

/** Aplica a preferência ao <html>: "system" segue prefers-color-scheme. */
function apply(pref: Pref) {
  const light = pref === "light" || (pref === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
  if (light) document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  document.documentElement.dataset.themePref = pref;
}

function subscribe(cb: () => void) {
  // A hidratação do <html> pode descartar os atributos que o script inline aplicou antes do React (o HTML do
  // servidor não os tem). Ao montar, se sumiram, reaplica a preferência salva — sem isso o tema "do sistema"
  // às vezes voltava ao escuro depois de recarregar (E2E intermitente do UX-02).
  if (!document.documentElement.dataset.themePref) apply(readPref());
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme-pref"] });
  // Em "sistema", acompanha a troca de tema do aparelho em tempo real.
  const mq = window.matchMedia("(prefers-color-scheme: light)");
  const onChange = () => { if (readPref() === "system") apply("system"); };
  mq.addEventListener("change", onChange);
  return () => { obs.disconnect(); mq.removeEventListener("change", onChange); };
}

/** Alterna Dark Executive (padrão) → Light Signature → Sistema; preferência local do navegador. */
export function ThemeToggle() {
  const pref = useSyncExternalStore<Pref | null>(subscribe, () => (document.documentElement.dataset.themePref as Pref) ?? readPref(), () => null);
  // null = ainda não hidratou: botão inerte, para não perder o clique antes do JavaScript.
  const current = pref ?? "dark";
  const next = ORDER[(ORDER.indexOf(current) + 1) % ORDER.length];
  const Icon = current === "light" ? Sun : current === "system" ? Monitor : Moon;
  return (
    <button
      type="button"
      disabled={pref === null}
      onClick={() => {
        apply(next);
        try {
          localStorage.setItem(KEY, next);
        } catch {
          // armazenamento indisponível: tema vale só nesta sessão
        }
      }}
      className="grid size-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-60"
      aria-label={`Tema ${LABEL[current]}. Ativar tema ${LABEL[next]}`}
      title={`Tema ${LABEL[current]}`}
    >
      <Icon className="size-4" />
    </button>
  );
}

/** Script inline mínimo para aplicar o tema antes da pintura (evita flash). */
export const themeInitScript = `try{var t=localStorage.getItem("${KEY}")||"dark";var l=t==="light"||(t==="system"&&matchMedia("(prefers-color-scheme: light)").matches);if(l)document.documentElement.dataset.theme="light";document.documentElement.dataset.themePref=t}catch(e){}`;
