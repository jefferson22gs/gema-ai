import type { ServiceDeps } from "../context";

/**
 * Busca global (Busca global, F1-08). Tudo roda sob RLS do usuário (db.asUser): cada fonte só devolve o que ele
 * já poderia ver na própria tela. Termo é tratado como texto literal (ILIKE com escape), limitado e com no máximo
 * N resultados por tipo.
 */
export type SearchKind = "page" | "transaction" | "task" | "project" | "event" | "contact" | "document" | "conversation" | "automation" | "shopping" | "habit" | "crm" | "trip";

export interface SearchHit {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle?: string;
  href: string;
}

/** Atalhos de navegação e ações (funcionalidades e configurações), pesquisáveis sem tocar o banco. */
export const COMMANDS: { title: string; href: string; keywords: string }[] = [
  { title: "Início", href: "/app", keywords: "dashboard painel resumo" },
  { title: "Conversar com o App Assessor", href: "/app/assistente", keywords: "assistente chat ia perguntar" },
  { title: "Novo lançamento / Finanças", href: "/app/financas", keywords: "despesa receita gasto dinheiro" },
  { title: "Lançamentos", href: "/app/financas/transacoes", keywords: "extrato transações" },
  { title: "Contas e transferências", href: "/app/financas/contas", keywords: "carteira poupança conta corrente transferir saldo" },
  { title: "Importar extrato (OFX/CSV)", href: "/app/financas/importar", keywords: "ofx csv banco arquivo" },
  { title: "Cartões e faturas", href: "/app/financas/cartoes", keywords: "cartão fatura limite parcelado" },
  { title: "Fluxo de caixa", href: "/app/financas/fluxo", keywords: "projeção saldo futuro recorrência" },
  { title: "Metas e dívidas", href: "/app/financas/planejamento", keywords: "objetivo poupança dívida quitar" },
  { title: "Patrimônio", href: "/app/financas/patrimonio", keywords: "bens ativos imóvel carro investimento" },
  { title: "Relatórios (PDF, Excel)", href: "/app/financas/relatorios", keywords: "exportar pdf xlsx" },
  { title: "Bancos (Open Finance)", href: "/app/financas/bancos", keywords: "conectar banco pluggy consentimento" },
  { title: "Agenda", href: "/app/agenda", keywords: "compromisso reunião calendário" },
  { title: "Agenda pública", href: "/app/agenda/publica", keywords: "agendamento link horários" },
  { title: "Tarefas", href: "/app/tarefas", keywords: "afazer kanban checklist" },
  { title: "Ata de reunião → tarefas", href: "/app/tarefas/reuniao", keywords: "reuniao transcricao decisoes encaminhamentos acoes" },
  { title: "Hábitos", href: "/app/habitos", keywords: "rotina sequência streak" },
  { title: "Compras", href: "/app/compras", keywords: "lista mercado" },
  { title: "Família: despesas divididas", href: "/app/familia", keywords: "dividir acerto quem deve" },
  { title: "Documentos", href: "/app/documentos", keywords: "cofre arquivo comprovante" },
  { title: "Viagens", href: "/app/viagens", keywords: "viagem roteiro ferias orcamento checklist mala" },
  { title: "Automações", href: "/app/automacoes", keywords: "rotina alerta automático" },
  { title: "Regras personalizadas", href: "/app/automacoes/regras", keywords: "quando entao gatilho condicao saldo baixo fatura limite" },
  { title: "Insights", href: "/app/insights", keywords: "padrao gasto acima analise sugestao" },
  { title: "Aprovações", href: "/app/aprovacoes", keywords: "pendente confirmar risco" },
  { title: "Conversas (inbox)", href: "/app/conversas", keywords: "whatsapp atendimento humano" },
  { title: "Membros e permissões", href: "/app/membros", keywords: "convidar família equipe papel" },
  { title: "Integrações", href: "/app/integracoes", keywords: "whatsapp google conectar" },
  { title: "Assinatura e plano", href: "/app/assinatura", keywords: "plano pagamento upgrade" },
  { title: "Configurações", href: "/app/configuracoes", keywords: "perfil preferências conta privacidade excluir exportar" },
  { title: "Segurança da conta (2 etapas)", href: "/app/configuracoes/seguranca", keywords: "mfa autenticador codigo senha sessoes sair aparelhos" },
  { title: "Notificações", href: "/app/notificacoes", keywords: "avisos alertas" },
  { title: "Memória do App Assessor", href: "/app/memoria", keywords: "lembrar preferências esquecer privacidade" },
  { title: "CRM (clientes e pipeline)", href: "/app/crm", keywords: "lead oportunidade proposta empresa venda" },
  { title: "Cobranças (PIX e boleto)", href: "/app/cobrancas", keywords: "cobrar cliente pix boleto asaas receber" },
  { title: "Financeiro da empresa (DRE)", href: "/app/empresa/financeiro", keywords: "contas pagar receber titulo dre centro custo" },
  { title: "O que posso pedir ao App Assessor?", href: "/app/ajuda/pedidos", keywords: "exemplos comandos ajuda" },
];

const norm = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function searchCommands(term: string, limit = 6): SearchHit[] {
  const words = norm(term).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return COMMANDS.filter((c) => { const hay = norm(`${c.title} ${c.keywords}`); return words.every((w) => hay.includes(w)); })
    .slice(0, limit).map((c) => ({ kind: "page", id: c.href, title: c.title, href: c.href }));
}

export async function globalSearch({ q, ctx }: ServiceDeps, rawTerm: string, perKind = 5): Promise<SearchHit[]> {
  const term = rawTerm.trim().slice(0, 80);
  if (term.length < 2) return searchCommands(term);
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const ws = ctx.workspaceId;
  const n = Math.min(perKind, 10);
  const run = <T>(sql: string, extra: unknown[] = []) => q.query<T>(sql, [ws, like, n, ...extra]);
  const [tx, tasks, projects, events, contacts, docs, convs, autos, lists, habits, accounts, trips] = await Promise.all([
    run<{ id: string; description: string; occurred_on: string; kind: string }>(
      `select id, description, to_char(occurred_on, 'DD/MM/YYYY') as occurred_on, kind from transactions
       where workspace_id = $1 and deleted_at is null and description ilike $2 escape '\\' order by occurred_on desc limit $3`),
    run<{ id: string; title: string; completed: boolean }>(
      "select id, title, completed_at is not null as completed from tasks where workspace_id = $1 and title ilike $2 escape '\\' order by completed_at nulls first, created_at desc limit $3"),
    run<{ id: string; name: string }>("select id, name from projects where workspace_id = $1 and name ilike $2 escape '\\' order by created_at desc limit $3"),
    run<{ id: string; title: string; starts_at: Date }>(
      "select id, title, starts_at from calendar_events where workspace_id = $1 and status <> 'cancelled' and title ilike $2 escape '\\' order by abs(extract(epoch from starts_at - now())) limit $3"),
    run<{ id: string; name: string; company: string | null }>(
      "select id, name, company from contacts where workspace_id = $1 and deleted_at is null and (name ilike $2 escape '\\' or company ilike $2 escape '\\' or email ilike $2 escape '\\') order by name limit $3"),
    // Documentos: nome, título e conteúdo indexado (full-text em português, sem acento — DOC-02).
    run<{ id: string; file_name: string; title: string | null; kind: string }>(
      `select id, file_name, title, kind from documents where workspace_id = $1 and deleted_at is null
       and (file_name ilike $2 escape '\\' or title ilike $2 escape '\\' or search_vector @@ plainto_tsquery('portuguese', app.fold_pt($4)))
       order by created_at desc limit $3`, [term]),
    run<{ id: string; title: string | null }>(
      `select c.id, coalesce(c.title, 'Conversa') as title from conversations c where c.workspace_id = $1
       and exists (select 1 from messages m where m.conversation_id = c.id and m.content ilike $2 escape '\\') order by c.updated_at desc limit $3`),
    run<{ id: string; name: string }>("select id, name from automation_rules where workspace_id = $1 and name ilike $2 escape '\\' limit $3"),
    run<{ id: string; name: string }>("select id, name from shopping_lists where workspace_id = $1 and archived_at is null and name ilike $2 escape '\\' limit $3"),
    run<{ id: string; name: string }>("select id, name from habits where workspace_id = $1 and archived_at is null and name ilike $2 escape '\\' limit $3"),
    // CRM: a RLS já restringe a quem tem crm.read; sem permissão volta vazio.
    run<{ id: string; name: string; company: string | null; kind: string }>(
      "select id, name, company, kind from crm_accounts where workspace_id = $1 and archived_at is null and (name ilike $2 escape '\\' or company ilike $2 escape '\\') order by name limit $3"),
    run<{ id: string; name: string; destination: string }>(
      "select id, name, destination from trips where workspace_id = $1 and (name ilike $2 escape '\\' or destination ilike $2 escape '\\') order by created_at desc limit $3"),
  ]);
  return [
    ...searchCommands(term, 3),
    ...tx.map((t) => ({ kind: "transaction" as const, id: t.id, title: t.description, subtitle: `${t.kind === "income" ? "Receita" : "Lançamento"} · ${t.occurred_on}`, href: `/app/financas/transacoes?q=${encodeURIComponent(t.description)}` })),
    ...tasks.map((t) => ({ kind: "task" as const, id: t.id, title: t.title, subtitle: t.completed ? "Tarefa concluída" : "Tarefa", href: `/app/tarefas?q=${encodeURIComponent(t.title)}${t.completed ? "&status=all" : ""}` })),
    ...projects.map((p) => ({ kind: "project" as const, id: p.id, title: p.name, subtitle: "Projeto", href: "/app/projetos" })),
    ...events.map((e) => ({ kind: "event" as const, id: e.id, title: e.title, subtitle: `Compromisso · ${new Date(e.starts_at).toLocaleDateString("pt-BR", { timeZone: ctx.timezone })}`, href: `/app/agenda?data=${new Date(e.starts_at).toLocaleDateString("sv-SE", { timeZone: ctx.timezone })}` })),
    ...contacts.map((c) => ({ kind: "contact" as const, id: c.id, title: c.name, subtitle: c.company ? `Contato · ${c.company}` : "Contato", href: "/app/contatos" })),
    ...docs.map((d) => ({ kind: "document" as const, id: d.id, title: d.title ?? d.file_name, subtitle: d.title ? `Documento · ${d.file_name}` : "Documento", href: `/app/documentos?q=${encodeURIComponent(term)}` })),
    ...convs.map((c) => ({ kind: "conversation" as const, id: c.id, title: c.title ?? "Conversa", subtitle: "Conversa", href: `/app/assistente?c=${c.id}` })),
    ...autos.map((a) => ({ kind: "automation" as const, id: a.id, title: a.name, subtitle: "Automação", href: "/app/automacoes" })),
    ...lists.map((l) => ({ kind: "shopping" as const, id: l.id, title: l.name, subtitle: "Lista de compras", href: `/app/compras?lista=${l.id}` })),
    ...habits.map((h) => ({ kind: "habit" as const, id: h.id, title: h.name, subtitle: "Hábito", href: "/app/habitos" })),
    ...accounts.map((a) => ({ kind: "crm" as const, id: a.id, title: a.name, subtitle: `${a.kind === "customer" ? "Cliente" : "Lead"}${a.company ? ` · ${a.company}` : ""}`, href: `/app/crm/clientes/${a.id}` })),
    ...trips.map((t) => ({ kind: "trip" as const, id: t.id, title: t.name, subtitle: `Viagem · ${t.destination}`, href: `/app/viagens/${t.id}` })),
  ];
}
