import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { EvolutionProvider } from "@/server/messaging/evolution";
import { acceptWebhook, processInboundEvent } from "@/server/messaging/ingest";
import { createLinkCode } from "@/server/messaging/verification";
import { addMemory } from "@/server/services/memories";
import { runJobs } from "@/server/jobs/queue";
import type { InboundMessage } from "@/server/messaging/types";
import { createTestDb, createUser } from "../db/harness";
import { pgliteDatabase } from "../support/pglite-db";
import { ScriptedModel } from "../support/fakes";

/**
 * WhatsApp centralizado: UM número do sistema atende todos os assinantes. O remetente é identificado pelo telefone
 * vinculado (código de uso único), e cada mensagem roda no contexto SÓ daquele titular. Este arquivo prova, com
 * clientes simultâneos e mensagens intercaladas, que nenhum dado vaza entre eles.
 */
let pg: PGlite;
let db: Database;
const SECRET = "evo-central-secret";
type Client = { id: string; personalWorkspaceId: string; phone: string; jid: string; tag: string };
const clients: Client[] = [];

const sent: { to: string; text: string }[] = [];
const provider = new EvolutionProvider({ baseUrl: "https://wa.central.test", instanceToken: "k", instance: "app-assessor", webhookSecret: SECRET }, (async (url: string | URL, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? "{}"));
  sent.push({ to: String(body.number ?? ""), text: String(body.text ?? body.description ?? "") });
  return new Response(JSON.stringify({ key: { id: `OUT-${sent.length}` } }), { status: 201 });
}) as typeof fetch);

/** Modelo que registra uma despesa com a etiqueta do PRÓPRIO remetente e responde com o resumo do mês dele. */
const model = new ScriptedModel((input) => {
  const text = String(input.text ?? "");
  const m = /gastei (\d+) (\S+)/i.exec(text);
  if (m) return { functionCalls: [{ name: "create_expense", args: { items: [{ description: m[2], amount: Number(m[1]), status: "paid" }] } }] };
  return { text: "ok" };
});

const event = (c: Client, id: string, text: string): InboundMessage =>
  ({ provider: "evolution", providerMessageId: id, from: c.phone, fromMe: false, type: "text", text, timestamp: new Date() }) as InboundMessage;

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  for (const [i, tag] of ["ana", "bruno", "carla"].entries()) {
    const u = await createUser(pg, `${tag}@central.test`);
    const phone = `+55119000000${i}0`;
    clients.push({ ...u, phone, jid: `${phone.slice(1)}@s.whatsapp.net`, tag });
    // Vincula pelo fluxo real: código gerado no painel e enviado ao número do sistema.
    const { code } = await createLinkCode(db, u.id, u.personalWorkspaceId, "evolution");
    await processInboundEvent({ db, provider, model: null, google: null }, event(clients[i], `LINK-${tag}`, `meu código ${code}`));
  }
});

describe("WhatsApp centralizado — isolamento entre assinantes", () => {
  it("os três números ficaram vinculados, cada um à sua conta", async () => {
    const rows = (await pg.query<{ address: string; user_id: string }>("select address, user_id from channel_accounts where provider = 'evolution' and status = 'verified' order by address")).rows;
    expect(rows.map((r) => [r.address, r.user_id])).toEqual(clients.map((c) => [c.phone, c.id]).sort());
  });

  it("mensagens intercaladas e simultâneas: cada despesa cai só na conta do remetente", async () => {
    const batch = clients.flatMap((c) => [1, 2, 3].map((n) => event(c, `M-${c.tag}-${n}`, `gastei ${n * 10} item-${c.tag}-${n}`)));
    // Intercala (ana1, bruno1, carla1, ana2…) e processa em paralelo, como a fila faria com vários workers.
    const interleaved = [0, 1, 2].flatMap((n) => clients.map((_, ci) => batch[ci * 3 + n]));
    await Promise.all(interleaved.map((e) => processInboundEvent({ db, provider, model, google: null }, e)));

    for (const c of clients) {
      const tx = (await pg.query<{ description: string; owner_id: string; workspace_id: string }>(
        "select description, owner_id, workspace_id from transactions where description like 'item-%' and owner_id = $1 order by description", [c.id],
      )).rows;
      expect(tx.map((t) => t.description)).toEqual([1, 2, 3].map((n) => `item-${c.tag}-${n}`));
      expect(tx.every((t) => t.workspace_id === c.personalWorkspaceId)).toBe(true);
    }
    // Nenhuma despesa de um cliente no workspace de outro.
    const cross = (await pg.query<{ n: number }>(
      `select count(*)::int as n from transactions t join workspace_members m on m.workspace_id = t.workspace_id
       where t.description like 'item-%' and split_part(t.description, '-', 2) <> (select split_part(email, '@', 1) from auth.users where id = m.user_id)`,
    )).rows[0].n;
    expect(cross).toBe(0);
  });

  it("cada resposta vai só para quem perguntou e cita só os dados dele", async () => {
    for (const c of clients) {
      const mine = sent.filter((s) => s.to === c.phone.slice(1) || s.to === c.phone);
      expect(mine.length).toBeGreaterThan(0);
      const others = clients.filter((o) => o.id !== c.id).map((o) => o.tag);
      for (const s of mine) for (const o of others) expect(s.text).not.toContain(`item-${o}`);
    }
  });

  it("memória e histórico de conversa ficam por titular (o modelo nunca vê a conversa de outro)", async () => {
    // Cada titular liga a memória e tem um fato próprio; depois todos conversam ao mesmo tempo.
    for (const c of clients) {
      await pg.query("insert into user_preferences (user_id, memory_enabled) values ($1, true) on conflict (user_id) do update set memory_enabled = true", [c.id]);
      const ctx = { userId: c.id, workspaceId: c.personalWorkspaceId, timezone: "America/Sao_Paulo", now: new Date(), channel: "whatsapp" as const };
      await db.asUser(c.id, (q) => addMemory({ q, ctx }, { category: "preference", content: `Prefiro segredo-${c.tag} nas reuniões` }));
    }
    model.calls.length = 0;
    await Promise.all(clients.map((c) => processInboundEvent({ db, provider, model, google: null }, event(c, `MEM-${c.tag}`, "quais minhas preferências de reuniões"))));
    expect(model.calls).toHaveLength(3);
    for (const call of model.calls) {
      const seen = clients.filter((c) => JSON.stringify(call).includes(`segredo-${c.tag}`));
      expect(seen).toHaveLength(1); // exatamente a memória do próprio remetente, nunca a de outro
    }
    // Histórico enviado ao modelo: nenhuma chamada mistura textos de dois clientes.
    for (const call of model.calls) {
      const joined = [call.text, ...(call.history ?? []).map((h) => h.text)].join(" ");
      const owners = clients.filter((c) => joined.includes(`-${c.tag}`));
      expect(owners.length).toBeLessThanOrEqual(1);
    }
  });

  it("número não vinculado não acessa dado nenhum", async () => {
    const before = sent.length;
    const r = await processInboundEvent({ db, provider, model, google: null }, { ...event(clients[0], "STRANGER-1", "gastei 999 intruso"), from: "+5511988887777" } as InboundMessage);
    expect((await pg.query("select 1 from transactions where description = 'intruso'")).rows).toHaveLength(0);
    // A resposta ao desconhecido (se houver) é só orientação, sem dado de ninguém.
    for (const s of sent.slice(before)) for (const c of clients) expect(s.text).not.toContain(`item-${c.tag}`);
    void r;
  });

  it("operação sensível pelo WhatsApp: resposta traz link de aprovação no app; 'sim' no canal não executa", async () => {
    const c = clients[1];
    const sensitive = new ScriptedModel(() => ({ functionCalls: [{ name: "create_contact", args: { name: `Sensivel-${c.tag}`, phone: "+5511944443333" } }] }));
    const before = sent.length;
    await processInboundEvent({ db, provider, model: sensitive, google: null }, event(c, `SENS-${c.tag}`, "salva o contato do fornecedor"));
    const reply = sent.slice(before).map((s) => s.text).join("\n");
    expect(reply).toMatch(/aprove no app/);
    expect(reply).toMatch(/\/app\/aprovar\/[A-Za-z0-9_-]{20,}/);
    expect(reply).not.toMatch(/1\) ✅ Confirmar/); // não oferece o "sim" do canal para esta operação

    await processInboundEvent({ db, provider, model: sensitive, google: null }, event(c, `SENS-SIM-${c.tag}`, "sim"));
    expect((await pg.query("select 1 from contacts where name = $1", [`Sensivel-${c.tag}`])).rows).toHaveLength(0);
    // O link ficou associado só a este titular.
    const links = (await pg.query<{ user_id: string }>("select user_id from approval_links")).rows;
    expect(links.every((l) => l.user_id === c.id)).toBe(true);
  });

  it("menu: 'menu' lista opções; número vira pedido ao assistente; '1' com pendência confirma em vez de abrir o menu", async () => {
    const c = clients[2];
    const seen: string[] = [];
    const echo = new ScriptedModel((input) => { seen.push(String(input.text ?? "")); return { text: "ok" }; });
    let before = sent.length;
    await processInboundEvent({ db, provider, model: echo, google: null }, event(c, `MENU-${c.tag}`, "menu"));
    expect(sent.slice(before).map((s) => s.text).join("\n")).toMatch(/1\. Minhas finanças[\s\S]*15\. Ajuda/);
    expect(seen).toEqual([]); // abrir o menu não chama a IA

    await processInboundEvent({ db, provider, model: echo, google: null }, event(c, `MENU5-${c.tag}`, "5"));
    expect(seen.at(-1)).toMatch(/compromissos de hoje e amanhã/); // item → pedido natural, mesmo pipeline de agentes

    // Com ação de rotina pendente (despesa alta), "1" confirma a ação — não abre o item 1 do menu.
    const big = new ScriptedModel(() => ({ functionCalls: [{ name: "create_expense", args: { items: [{ description: `alto-${c.tag}`, amount: 9000, status: "paid" }] } }] }));
    await processInboundEvent({ db, provider, model: big, google: null }, event(c, `BIG-${c.tag}`, "gastei 9000 no curso"));
    before = sent.length;
    await processInboundEvent({ db, provider, model: echo, google: null }, event(c, `BIG1-${c.tag}`, "1"));
    expect((await pg.query("select 1 from transactions where description = $1 and owner_id = $2", [`alto-${c.tag}`, c.id])).rows).toHaveLength(1);
    expect(sent.slice(before).map((s) => s.text).join("\n")).not.toMatch(/Minhas finanças/);
  });

  it("pela fila: lote com mensagens de clientes diferentes é enfileirado uma vez e processado isolado", async () => {
    const payload = (c: Client, id: string, text: string) => JSON.stringify({
      event: "messages.upsert", instance: "app-assessor",
      data: { key: { id, remoteJid: c.jid, fromMe: false }, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) },
    });
    const h = new Headers({ "x-evo-secret": SECRET });
    for (const c of clients) {
      expect(await acceptWebhook({ db, provider }, payload(c, `Q-${c.tag}`, `gastei 7 fila-${c.tag}`), h)).toMatchObject({ status: "queued", queued: 1 });
      expect(await acceptWebhook({ db, provider }, payload(c, `Q-${c.tag}`, `gastei 7 fila-${c.tag}`), h)).toMatchObject({ status: "duplicate" });
    }
    await runJobs(db, {
      "whatsapp.inbound": async (p) => {
        const raw = p.event as InboundMessage & { timestamp: string };
        await processInboundEvent({ db, provider, model, google: null }, { ...raw, timestamp: new Date(raw.timestamp) });
      },
    }, new Date(), 10);
    for (const c of clients) {
      const rows = (await pg.query<{ owner_id: string }>("select owner_id from transactions where description = $1", [`fila-${c.tag}`])).rows;
      expect(rows).toEqual([{ owner_id: c.id }]);
    }
  });
});
