/** Permissões expressas como capacidades do dia a dia; cada uma mapeia para módulo × ação aplicado no banco. */
export const CAPABILITIES = [
  { key: "shared_expenses.read", label: "Consultar despesas compartilhadas" },
  { key: "shared_expenses.write", label: "Registrar despesas compartilhadas", hint: "Sem acesso ao financeiro pessoal" },
  { key: "finance.read", label: "Consultar finanças compartilhadas (orçamento, metas)" },
  { key: "finance.write", label: "Lançar no financeiro do workspace" },
  { key: "tasks.write", label: "Criar e editar tarefas" },
  { key: "calendar.write", label: "Criar compromissos" },
  { key: "shopping.write", label: "Gerenciar listas de compras" },
  { key: "documents.read", label: "Consultar documentos compartilhados" },
  { key: "documents.write", label: "Enviar documentos" },
  { key: "reports.export", label: "Exportar relatórios" },
] as const;

export const CAPABILITY_KEYS: string[] = CAPABILITIES.map((c) => c.key);

/** Só o proprietário concede gestão de membros (validado também no banco). */
export const OWNER_ONLY_CAPABILITY = { key: "members.manage", label: "Convidar e gerenciar membros", hint: "Só o proprietário concede" } as const;
