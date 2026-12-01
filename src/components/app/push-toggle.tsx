"use client";

import { useEffect, useState } from "react";
import { BellOff, BellRing } from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";

type State = "loading" | "unsupported" | "denied" | "off" | "on" | "ios-install";

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/**
 * Ativar/desativar notificações push neste aparelho (UX-06). O pedido de permissão só acontece no clique.
 * iPhone/iPad: push só funciona com o app instalado na tela inicial (iOS 16.4+).
 */
export function PushToggle({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
      const standalone = window.matchMedia("(display-mode: standalone)").matches;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(ios && !standalone ? "ios-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setState("denied");
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  if (!vapidPublicKey) return <Alert tone="neutral">Notificações push não configuradas nesta instalação.</Alert>;
  if (state === "loading") return <p className="text-sm text-muted">Verificando este aparelho…</p>;
  if (state === "unsupported") return <Alert tone="neutral">Este navegador não suporta notificações push. Você continua recebendo avisos no painel e por e-mail.</Alert>;
  if (state === "ios-install") return <Alert tone="neutral" title="iPhone/iPad">Instale o App Assessor na tela inicial (Compartilhar → Adicionar à Tela de Início) e abra por lá para ativar notificações.</Alert>;
  if (state === "denied") return <Alert tone="warning">As notificações foram bloqueadas neste navegador. Libere nas configurações do site e recarregue.</Alert>;

  const enable = async () => {
    setBusy(true);
    setError(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("denied");
      const reg = (await navigator.serviceWorker.getRegistration("/")) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) });
      const r = await fetch("/api/push/subscription", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!r.ok) {
        await sub.unsubscribe().catch(() => undefined);
        throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Falha ao ativar.");
      }
      setState("on");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao ativar.");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError(null);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await fetch("/api/push/subscription", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setError("Falha ao desativar.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">{state === "on" ? "Notificações ativas neste aparelho." : "Receba lembretes e alertas mesmo com o app fechado."}</p>
      {state === "on"
        ? <Button variant="secondary" onClick={disable} disabled={busy}><BellOff />Desativar neste aparelho</Button>
        : <Button onClick={enable} disabled={busy}><BellRing />{busy ? "Ativando…" : "Ativar notificações"}</Button>}
      {error ? <Alert tone="danger">{error}</Alert> : null}
    </div>
  );
}
