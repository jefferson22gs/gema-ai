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
import { evolutionProvider, metaProvider, primaryWhatsApp, selectedWhatsAppProvider, whaileysProvider } from "@/server/runtime";
import { isEnabled } from "@/server/admin/control";
import { loadPlatformSettings } from "@/server/admin/settings";
import { unknownSenderReply } from "@/server/messaging/ingest";
import { requireAdminPermission } from "@/server/session";
import { EnginePair } from "@/components/admin/engine-pair";
import { disconnectCentralAction, restartCentralAction, revokeChannelAction, selectEngineAction, toggleEngineAction } from "./actions";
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
      {tab === "conexao" ? (s.adminRole === "super_admin" ? <Connection /> : <Alert>O pareamento do número central exige acesso de Owner.</Alert>) : null}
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

async function EngineCard({ engine, title, active, enabled }: { engine: "evolution" | "baileys_whaileys"; title: string; active: boolean; enabled: boolean }) {
  const provider = engine === "evolution" ? evolutionProvider() : whaileysProvider();
  if (!provider) {
    return (
      <Card>
        <CardHeader title={title} action={<StatusPill status="not_configured" />} />
        <CardBody className="text-sm text-muted">
          Credenciais ausentes no servidor ({engine === "evolution" ? "EVOLUTION_*" : "WHAILEYS_*"}). Configure na Vercel e republique.
        </CardBody>
      </Card>
    );
  }
  let session: { state: string; me: string | null } | null = null;
  let error: string | null = null;
  try { const health = await provider.health(); session = { state: health.status === "connected" ? "open" : health.status, me: null }; } catch { error = "Sem resposta do motor."; }
  const state = session?.state ?? "erro";
  const open = state === "open";
  return (
    <Card>
      <CardHeader
        title={title}
        description={active ? "Motor principal: recebe e responde os clientes." : "Reserva: não responde clientes enquanto outro motor for o principal."}
        action={<StatusPill status={open ? "connected" : error ? "error" : "pending"} />}
      />
      <CardBody className="space-y-3 text-sm">
        <p className="flex flex-wrap items-center gap-2">
          Estado: <strong>{open ? "conectado" : state}</strong>
          {active ? <Badge tone="success">principal</Badge> : null}
          <Badge tone={enabled ? "success" : "neutral"}>{enabled ? "ligado" : "desligado"}</Badge>
          {session?.me ? <span className="text-muted">· {session.me.replace(/\D/g, "").replace(/^(\d{4})\d+(\d{4})$/, "+$1 •••• $2")}</span> : null}
        </p>
        {error ? <Alert tone="danger">Motor indisponível: {error}</Alert> : null}
        <div className="flex flex-wrap gap-2">
          {!open ? <EnginePair engine={engine} /> : null}
          <form action={restartCentralAction}>
            <input type="hidden" name="engine" value={engine} />
            <Button type="submit" variant="secondary">Reiniciar sessão</Button>
          </form>
          {!active ? (
            <form action={selectEngineAction}>
              <input type="hidden" name="engine" value={engine} />
              <Button type="submit" variant="secondary">Tornar principal</Button>
            </form>
          ) : null}
          <form action={toggleEngineAction}>
            <input type="hidden" name="engine" value={engine} />
            <input type="hidden" name="enabled" value={String(!enabled)} />
            <Button type="submit" variant="secondary">{enabled ? "Desligar" : "Ligar"}</Button>
          </form>
        </div>
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Desconectar este número</summary>
          <form action={disconnectCentralAction} className="mt-2 flex flex-wrap items-end gap-2">
            <input type="hidden" name="engine" value={engine} />
            <label>Digite DESCONECTAR para confirmar<Input name="confirm" autoComplete="off" /></label>
            <Button type="submit" variant="secondary">Desconectar</Button>
          </form>
          <p className="mt-1">Interrompe o atendimento de todos os clientes neste motor até reconectar.</p>
        </details>
      </CardBody>
    </Card>
  );
}

async function Connection() {
  await loadPlatformSettings(db);
  const active = selectedWhatsAppProvider() ?? (primaryWhatsApp()?.name ?? "");
  const [evoOn, whOn] = await Promise.all([isEnabled(db, "integration.evolution"), isEnabled(db, "integration.baileys_whaileys")]);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader title="Motor do número central" description="Só o motor principal responde os clientes (evita resposta dupla). A troca vale em até 30 segundos, sem deploy." />
        <CardBody>
          <form action={selectEngineAction} className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">Motor principal
              <select name="engine" defaultValue={active || "auto"} className="h-10 rounded-lg border border-border bg-bg px-3 text-sm text-fg">
                <option value="evolution">Evolution (texto, mídia, áudio)</option>
                <option value="baileys_whaileys">Whaileys (botões e listas)</option>
                <option value="meta_cloud">WhatsApp Cloud API (Meta)</option>
                <option value="auto">Automático (Meta › Whaileys › Evolution)</option>
              </select>
            </label>
            <Button type="submit">Salvar motor</Button>
          </form>
        </CardBody>
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <EngineCard engine="evolution" title="Evolution API" active={active === "evolution"} enabled={evoOn} />
        <EngineCard engine="baileys_whaileys" title="Whaileys" active={active === "baileys_whaileys"} enabled={whOn} />
      </div>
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
