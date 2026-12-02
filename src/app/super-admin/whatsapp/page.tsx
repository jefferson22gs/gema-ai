import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { AdminTable, Metric } from "@/components/admin/table";
import { Alert, Badge, Button, Card, CardBody, CardHeader, Input, StatusPill } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { auditAdminView } from "@/server/admin/queries";
import { linkedClients, whatsappOverview, whatsappSecurityEvents } from "@/server/admin/whatsapp-central";
import { listDeadJobs } from "@/server/admin/control";
import { metaProvider, primaryWhatsApp, whaileysProvider } from "@/server/runtime";
import { unknownSenderReply } from "@/server/messaging/ingest";
import { requireAdminPermission } from "@/server/session";
import { connectCentralAction, disconnectCentralAction, revokeChannelAction } from "./actions";
import { requeueJobAction } from "../monitoramento/actions";

export const metadata: Metadata = { title: "WhatsApp central" };

const TABS = [
  ["visao", "Visão geral"], ["conexao", "Conexão"], ["clientes", "Clientes vinculados"], ["filas", "Filas"],
  ["atendimento", "Atendimento humano"], ["config", "Configurações"], ["seguranca", "Segurança e auditoria"],
] as const;
type Tab = (typeof TABS)[number][0];
const TZ = "America/Sao_Paulo";
const dt = (d: Date | null) => (d ? formatDateTime(d, TZ) : "—");

export default async function WhatsAppCentral({ searchParams }: PageProps<"/super-admin/whatsapp">) {
  await connection();
  const s = await requireAdminPermission("integrations.read");
  const sp = await searchParams;
  const tab: Tab = (TABS.find(([k]) => k === sp.aba)?.[0] ?? "visao") as Tab;
  await auditAdminView(s.userId, `whatsapp:${tab}`);

  const wh = whaileysProvider();
  const meta = metaProvider();
  const providers = [wh ? "baileys_whaileys" : null, meta ? "meta_cloud" : null, "evolution"].filter(Boolean) as string[];

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">Um único número do App Assessor atende todos os assinantes. O cliente só manda mensagem; o QR Code é exclusivo da administração deste número.</p>
      <nav aria-label="Seções do WhatsApp" data-tour="wa-tabs" className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map(([k, label]) => (
          <Link key={k} href={`/super-admin/whatsapp?aba=${k}`} aria-current={tab === k ? "page" : undefined}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${tab === k ? "border-gold text-fg" : "border-transparent text-muted hover:text-fg"}`}>{label}</Link>
        ))}
      </nav>
      {tab === "visao" ? <Overview providers={providers} /> : null}
      {tab === "conexao" ? <Connection /> : null}
      {tab === "clientes" ? <Clients search={typeof sp.q === "string" ? sp.q : ""} /> : null}
      {tab === "filas" ? <Queues /> : null}
      {tab === "atendimento" ? <HumanCare /> : null}
      {tab === "config" ? <Settings /> : null}
      {tab === "seguranca" ? <Security /> : null}
    </div>
  );
}

async function Overview({ providers }: { providers: string[] }) {
  const [o, health] = await Promise.all([whatsappOverview(db, providers), primaryWhatsApp()?.health()]);
  return (
    <>
      <div data-tour="wa-overview" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label="Conexão do número central" value={health ? (health.status === "connected" ? "Conectado" : health.detail) : "Não configurado"} tone={!health || health.status !== "connected" ? "warning" : undefined} />
        <Metric label="Clientes vinculados" value={o.linked} />
        <Metric label="Ativos nos últimos 7 dias" value={o.active7d} />
        <Metric label="Última mensagem recebida" value={dt(o.lastInboundAt)} />
        <Metric label="Recebidas (24 h)" value={o.inbound24h} />
        <Metric label="Respondidas (24 h)" value={o.outbound24h} />
        <Metric label="Falhas de entrega (24 h)" value={o.failedDeliveries24h} tone={o.failedDeliveries24h ? "danger" : undefined} />
        <Metric label="Tempo médio de processamento" value={o.queue.avgSeconds24h === null ? "—" : `${o.queue.avgSeconds24h} s`} />
        <Metric label="Chamadas de IA (24 h)" value={o.ai24h.calls} />
        <Metric label="Custo de IA (24 h)" value={`US$ ${o.ai24h.costUsd.toFixed(4)}`} />
        <Metric label="Falhas de IA (24 h)" value={o.ai24h.failures} tone={o.ai24h.failures ? "warning" : undefined} />
        <Metric label="Aprovações aguardando o app" value={o.approvalsPending} />
      </div>
      <p className="text-xs text-subtle">Números agregados. O conteúdo das conversas não é exibido aqui.</p>
    </>
  );
}

async function Connection() {
  if (primaryWhatsApp()?.name === "evolution") {
    const health = await primaryWhatsApp()?.health();
    return (
      <Alert tone={health?.status === "connected" ? "success" : "warning"} title={`Evolution: ${health?.status === "connected" ? "conectado" : "aguardando pareamento"}`}>
        Este número é administrado no host Evolution. O QR não é armazenado nem exibido no painel.
      </Alert>
    );
  }
  const wh = whaileysProvider();
  if (!wh) {
    return (
      <Alert tone="warning" title="Número central não configurado">
        Defina WHAILEYS_API_URL, WHAILEYS_INSTANCE, WHAILEYS_TOKEN e WHAILEYS_WEBHOOK_SECRET no ambiente do servidor (nunca no código) e o
        NEXT_PUBLIC_WHATSAPP_NUMBER público. Webhook do motor: <code>/api/webhooks/whaileys</code>. Pendência registrada em BLOCKERS (BLK-03).
      </Alert>
    );
  }
  let session: Awaited<ReturnType<typeof wh.session>> | null = null;
  let error: string | null = null;
  try { session = await wh.session(); } catch (e) { error = e instanceof Error ? e.message : "erro"; }
  const state = session?.state ?? "erro";
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader title="Sessão do número central" action={<StatusPill status={state === "open" ? "connected" : error ? "error" : "pending"} />} />
        <CardBody className="space-y-3 text-sm">
          <p>Estado: <strong>{state}</strong>{session?.me ? <> · número {session.me.replace(/\D/g, "").replace(/^(\d{4})\d+(\d{4})$/, "+$1 •••• $2")}</> : null}</p>
          {error ? <Alert tone="danger">Motor indisponível: {error}</Alert> : null}
          {session?.qr ? (
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element -- data URL efêmera do motor, não é asset */}
              <img src={session.qr} alt="QR Code do número central" className="size-56 rounded-lg bg-white p-2" />
              <p className="mt-2 text-xs text-subtle">Vence em ~20 s. Atualize a página para um novo. Não é armazenado.</p>
            </div>
          ) : null}
          {session?.pairingCode ? <p>Código de pareamento: <code className="text-lg">{session.pairingCode}</code></p> : null}
          {state !== "open" ? (
            <form action={connectCentralAction} className="flex flex-wrap items-end gap-2">
              <label className="text-xs text-muted">Telefone (opcional, para código de 8 dígitos)<Input name="phone" inputMode="numeric" placeholder="5511999998888" /></label>
              <Button type="submit">Conectar / gerar QR</Button>
            </form>
          ) : null}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Desconectar o número central" description="Interrompe o atendimento de TODOS os clientes até reconectar." />
        <CardBody>
          <form action={disconnectCentralAction} className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">Digite DESCONECTAR para confirmar<Input name="confirm" autoComplete="off" /></label>
            <Button type="submit" variant="secondary">Desconectar</Button>
          </form>
        </CardBody>
      </Card>
    </div>
  );
}

async function Clients({ search }: { search: string }) {
  const list = await linkedClients(db, { search });
  return (
    <>
      <form className="flex gap-2" action="/super-admin/whatsapp">
        <input type="hidden" name="aba" value="clientes" />
        <Input name="q" defaultValue={search} placeholder="Nome ou últimos 4 dígitos" aria-label="Pesquisar" />
        <Button type="submit" variant="secondary">Pesquisar</Button>
      </form>
      <AdminTable
        headers={["Cliente", "Telefone", "Plano", "Assinatura", "Vinculado em", "Última interação", "IA (30 d)", "Status", "Revogar"]}
        empty="Nenhum cliente vinculado."
        rows={list.map((c) => [
          c.name, c.phoneMasked, c.plan ?? "—", c.subscription ?? "—", dt(c.linkedAt), dt(c.lastInboundAt), c.aiCalls30d,
          <Badge key="s" tone={c.status === "verified" ? "success" : "neutral"}>{c.status === "verified" ? "ativo" : c.status}</Badge>,
          c.status === "verified" ? (
            <form key="r" action={revokeChannelAction} className="flex gap-1">
              <input type="hidden" name="id" value={c.channelId} />
              <Input name="reason" placeholder="Motivo" required minLength={5} className="h-8 w-32" />
              <Button type="submit" size="sm" variant="secondary">Revogar</Button>
            </form>
          ) : "—",
        ])}
      />
    </>
  );
}

async function Queues() {
  const [o, dead] = await Promise.all([whatsappOverview(db, ["baileys_whaileys", "meta_cloud", "evolution"]), listDeadJobs(db, 100)]);
  const waDead = dead.filter((d) => d.kind.startsWith("whatsapp."));
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-5">
        <Metric label="Pendentes" value={o.queue.pending} />
        <Metric label="Em processamento" value={o.queue.running} />
        <Metric label="Com falha (retentando)" value={o.queue.failed} tone={o.queue.failed ? "warning" : undefined} />
        <Metric label="Dead letter" value={o.queue.dead} tone={o.queue.dead ? "danger" : undefined} />
        <Metric label="Concluídos (24 h)" value={o.queue.succeeded24h} />
      </div>
      <AdminTable
        headers={["Tipo", "Tentativas", "Último erro", "Atualizado", ""]}
        empty="Nenhuma mensagem no dead letter."
        rows={waDead.map((d) => [d.kind, d.attempts, d.last_error ?? "—", dt(d.updated_at), (
          <form key="q" action={requeueJobAction}><input type="hidden" name="id" value={d.id} /><Button size="sm" variant="secondary" type="submit">Reprocessar</Button></form>
        )])}
      />
      <p className="text-xs text-subtle">Payloads não são exibidos (podem conter dados pessoais). Reprocessar respeita a deduplicação por mensagem.</p>
    </>
  );
}

function HumanCare() {
  return (
    <Card>
      <CardHeader title="Atendimento humano" />
      <CardBody className="space-y-2 text-sm text-muted">
        <p>Assumir, pausar a IA, usar o copiloto, responder e devolver à IA acontecem na <strong>Central de Conversas</strong> de cada workspace, com exclusão mútua IA × humano.</p>
        <p>O Super Admin não lê conversas privadas. Suporte só acessa uma conversa com concessão temporária dada pelo titular, justificativa e auditoria por leitura.</p>
        <Link href="/app/conversas" className="text-gold underline">Abrir a Central de Conversas</Link>
      </CardBody>
    </Card>
  );
}

function Settings() {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Orientação a número desconhecido" description="Enviada no máximo 1 vez a cada 24 h por número. Nunca consulta dados nem aciona agentes." />
        <CardBody><pre className="whitespace-pre-wrap rounded-md bg-bg-elevated p-3 text-sm">{unknownSenderReply()}</pre></CardBody>
      </Card>
      <Card>
        <CardHeader title="Política de segurança" />
        <CardBody className="text-sm text-muted">
          <ul className="list-disc space-y-1 pl-5">
            <li>Nível 1 (consultas) e 2 (rotina): direto pelo WhatsApp, dentro das permissões e da privacidade do canal escolhida pelo cliente.</li>
            <li>Nível 3 (sensível): link de aprovação de uso único, 15 min, exige login no app. &quot;Sim&quot; no WhatsApp não autoriza.</li>
            <li>Nível 4 (pagamentos, transferências, investimentos, crédito): bloqueado.</li>
          </ul>
        </CardBody>
      </Card>
    </div>
  );
}

async function Security() {
  const ev = await whatsappSecurityEvents(db, 80);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <AdminTable headers={["Evento", "Origem", "Quando"]} empty="Sem eventos."
        rows={ev.audits.map((a) => [a.action, a.actor_type, dt(a.created_at)])} />
      <AdminTable headers={["Tentativa de vínculo", "Resultado", "Quando"]} empty="Sem tentativas."
        rows={ev.linkAttempts.map((a) => [a.phoneMasked, a.success ? "ok" : "falhou", dt(a.createdAt)])} />
    </div>
  );
}
