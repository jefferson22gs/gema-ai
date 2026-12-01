"use client";

import { useState } from "react";
import { Copy, ExternalLink, Loader2, MessageCircle } from "lucide-react";
import { createWhatsAppLinkCode } from "@/app/app/integracoes/actions";
import { Alert, Button } from "@/components/ui/primitives";

/**
 * Vínculo em 1 clique ao número ÚNICO do App Assessor (o cliente não conecta o próprio WhatsApp nem lê QR Code).
 * O código de uso único vai pronto na mensagem; quem enviar prova a posse do número e passa a falar com o assessor.
 */
export function WhatsAppLinkCode() {
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<{ code?: string; expiresAt?: string; number?: string | null; error?: string } | null>(null);
  const digits = state?.number?.replace(/\D/g, "");
  const message = state?.code ? `Quero vincular meu WhatsApp ao App Assessor. Código: ${state.code}` : "";
  return (
    <div className="space-y-3">
      <Button
        onClick={async () => {
          setBusy(true);
          const r = await createWhatsAppLinkCode();
          setState(r);
          setBusy(false);
          // Com o número oficial configurado, abre direto a conversa com a mensagem pronta.
          const d = r.number?.replace(/\D/g, "");
          if (r.code && d) window.open(`https://wa.me/${d}?text=${encodeURIComponent(`Quero vincular meu WhatsApp ao App Assessor. Código: ${r.code}`)}`, "_blank", "noopener,noreferrer");
        }}
        disabled={busy}
      >
        {busy ? <Loader2 className="animate-spin" /> : <MessageCircle />} Vincular pelo WhatsApp
      </Button>
      <p className="text-[11px] text-subtle">Abre o WhatsApp com a mensagem pronta para o número oficial do App Assessor. É só tocar em enviar.</p>
      {state?.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state?.code ? (
        <div className="rounded-lg border border-gold/40 bg-gold-soft p-4">
          {digits ? (
            <a className="inline-flex items-center gap-1.5 text-sm font-medium text-gold underline" href={`https://wa.me/${digits}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" /> Não abriu? Toque aqui para abrir a conversa
            </a>
          ) : (
            <p className="text-xs text-muted">O número oficial ainda não foi configurado. Envie o código abaixo assim que ele estiver disponível.</p>
          )}
          <p className="mt-3 text-xs text-muted">Ou envie este código manualmente{state.number ? ` para ${state.number}` : ""}:</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="rounded-md bg-bg-elevated px-3 py-2 font-mono text-lg tracking-wider text-fg">{state.code}</code>
            <button type="button" aria-label="Copiar código" className="rounded-md p-2 text-muted hover:text-fg" onClick={() => navigator.clipboard?.writeText(state.code!)}>
              <Copy className="size-4" />
            </button>
          </div>
          <p className="mt-2 text-[11px] text-subtle">Uso único · expira às {new Date(state.expiresAt!).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}. Não compartilhe este código.</p>
        </div>
      ) : null}
    </div>
  );
}
