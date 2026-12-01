import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { z } from "zod";
import { ShieldCheck, ShieldX } from "lucide-react";
import { Alert, Badge, Button, Card, CardBody, CardHeader, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { DomainError } from "@/server/context";
import { googleGateway } from "@/server/runtime";
import { decideApprovalLink, openApprovalLink } from "@/server/services/approval-links";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Aprovar operação", robots: { index: false, follow: false } };

const Token = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/);

async function decide(form: FormData) {
  "use server";
  const s = await requireSession();
  const token = Token.parse(form.get("token"));
  const decision = form.get("decision") === "approve" ? "approve" : "reject";
  let result: string;
  try {
    const r = await decideApprovalLink({ db, ctx: actorContext(s), google: googleGateway() }, token, decision);
    result = r.status === "succeeded" ? "aprovada" : r.status === "rejected" ? "rejeitada" : "falhou";
  } catch (e) {
    result = e instanceof DomainError ? "indisponivel" : "falhou";
  }
  redirect(`/app/aprovacoes?resultado=${result}`);
}

async function Content({ params }: { params: PageProps<"/app/aprovar/[token]">["params"] }) {
  const { token } = await params;
  const s = await requireSession(); // sem sessão ⇒ login e volta para cá
  const parsed = Token.safeParse(token);
  const view = parsed.success ? await openApprovalLink(db, actorContext(s), parsed.data).catch(() => null) : null;
  if (!view) {
    return <Alert tone="danger" title="Link inválido">Este link não existe ou pertence a outra conta. Nenhuma ação foi executada.</Alert>;
  }
  if (view.status !== "pending") {
    const msg = view.status === "expired" ? "Este link expirou. Peça a operação de novo pelo WhatsApp ou pelo painel." : "Esta operação já foi decidida.";
    return <Alert tone="warning" title="Não é mais possível aprovar">{msg}</Alert>;
  }
  return (
    <Card>
      <CardHeader title="Confirme a operação" description="Você está logado na sua conta. Revise com atenção: a ação só é executada se você aprovar aqui." />
      <CardBody className="space-y-4">
        <div className="rounded-lg border border-border bg-bg-elevated p-4">
          <div className="mb-2 flex items-center gap-2"><Badge tone="warning">Sensível</Badge><span className="text-xs text-subtle">{view.tool}</span></div>
          <p className="text-fg">{view.summary}</p>
          <p className="mt-2 text-xs text-subtle">Pedido em {formatDateTime(view.createdAt, s.profile.timezone)} · expira {formatDateTime(view.expiresAt, s.profile.timezone)}</p>
        </div>
        <form action={decide} className="flex flex-wrap gap-3">
          <input type="hidden" name="token" value={parsed.success ? parsed.data : ""} />
          <Button type="submit" name="decision" value="approve"><ShieldCheck /> Aprovar e executar</Button>
          <Button type="submit" name="decision" value="reject" variant="secondary"><ShieldX /> Rejeitar</Button>
        </form>
        <p className="text-[11px] text-subtle">Uso único. Se o pedido não foi seu, rejeite e troque a senha.</p>
      </CardBody>
    </Card>
  );
}

export default function AprovarPage(props: PageProps<"/app/aprovar/[token]">) {
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Aprovação segura" description="Operação sensível pedida pelo WhatsApp." />
      <Suspense fallback={<Skeleton className="h-64" />}><Content params={props.params} /></Suspense>
    </div>
  );
}
