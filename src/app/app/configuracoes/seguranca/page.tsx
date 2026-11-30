import type { Metadata } from "next";
import { Suspense } from "react";
import { MfaSettings, SignOutOthers } from "@/components/app/security-settings";
import { Alert, Card, CardBody, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { listTotpFactors, type MfaClient } from "@/server/auth/mfa";
import { requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Segurança da conta" };

async function Content() {
  await requireSession();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return <Alert tone="warning" title="Não configurado">Autenticação (Supabase) não configurada nesta instalação.</Alert>;
  const factors = await listTotpFactors(supabase.auth.mfa as unknown as MfaClient).catch(() => null);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Verificação em duas etapas" description="Além da senha, um código do aplicativo autenticador no celular." />
        <CardBody>
          {factors === null
            ? <Alert tone="warning">Não foi possível consultar agora. Tente novamente em instantes.</Alert>
            : <MfaSettings factors={factors.filter((f) => f.status === "verified").map((f) => ({ id: f.id, name: (f.friendly_name ?? "Autenticador").replace(/\s+\S+$/, ""), createdAt: f.created_at }))} />}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Sessões" description="O provedor de login não informa a lista de aparelhos conectados; você pode encerrar todos os outros de uma vez." />
        <CardBody><SignOutOthers /></CardBody>
      </Card>
    </div>
  );
}

export default function SegurancaPage() {
  return (
    <>
      <PageHeader title="Segurança da conta" />
      <Suspense fallback={<Skeleton className="h-72" />}><Content /></Suspense>
    </>
  );
}
