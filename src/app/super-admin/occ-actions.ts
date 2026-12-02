"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { saveRule, runRule, type AdminTrigger, type Condition } from "@/server/admin/automations";
import { saveSiteDraft, publishSiteVersion } from "@/server/admin/site-content";
import {
  removeAdmin, saveQuickReply, schedulePriceChange, setAdminMfaPolicy, updateCase, upsertAdmin,
} from "@/server/admin/operations";
import { assertAdminPermission, type AdminRole } from "@/server/admin/permissions";
import { DomainError } from "@/server/context";
import { requireAdminPermission } from "@/server/session";

/** Server actions do Control Center: cada uma valida a permissão no servidor; erros de domínio voltam como texto. */
export interface FormState { ok?: string; error?: string }

async function run(fn: () => Promise<string>): Promise<FormState> {
  try {
    const ok = await fn();
    refresh();
    return { ok };
  } catch (e) {
    if (e instanceof z.ZodError) return { error: e.issues[0]?.message ?? "Dados inválidos." };
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}
const reais = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) throw new DomainError("invalid", "Valor inválido.");
  return Math.round(n * 100);
};
const confirmed = (f: FormData) => {
  if (String(f.get("confirm") ?? "").trim().toUpperCase() !== "CONFIRMAR") throw new DomainError("invalid", "Digite CONFIRMAR para prosseguir.");
};

/* Preço */
export async function priceAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("billing.manage");
    confirmed(f);
    const when = String(f.get("effective") ?? "");
    const effectiveFrom = when ? new Date(`${when}T00:00:00-03:00`) : new Date();
    const id = await schedulePriceChange(db, s.userId, { planId: String(f.get("plan")), priceCents: reais(f.get("price")), effectiveFrom, note: String(f.get("note") ?? "") });
    return `Versão de preço #${id} registrada. Vale só para novas assinaturas a partir de ${effectiveFrom.toLocaleDateString("pt-BR")}.`;
  });
}

/* Equipe */
export async function teamAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("team.manage");
    const op = String(f.get("op"));
    if (op === "remove") { confirmed(f); await removeAdmin(db, s.userId, z.string().uuid().parse(f.get("userId"))); return "Acesso removido."; }
    await upsertAdmin(db, s.userId, {
      email: z.string().email("E-mail inválido.").parse(f.get("email")),
      role: z.enum(["super_admin", "admin", "finance", "support", "marketing", "technical", "auditor"]).parse(f.get("role")) as AdminRole,
      status: f.get("status") === "suspended" ? "suspended" : "active",
    });
    return "Administrador salvo.";
  });
}

export async function mfaPolicyAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("team.manage");
    const enable = f.get("enable") === "1";
    const supabase = await createSupabaseServerClient();
    const { data } = (await supabase?.auth.mfa.getAuthenticatorAssuranceLevel()) ?? { data: null };
    await setAdminMfaPolicy(db, s.userId, enable, data?.currentLevel === "aal2");
    return enable ? "2 fatores agora é obrigatório para administradores." : "2 fatores voltou a ser opcional.";
  });
}

/* Suporte */
export async function caseAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("support.manage");
    const due = String(f.get("due") ?? "");
    await updateCase(db, s.userId, {
      id: z.string().uuid().parse(f.get("id")),
      status: String(f.get("status") || "") || undefined,
      priority: String(f.get("priority") || "") || undefined,
      category: String(f.get("category") || "").slice(0, 40) || null,
      dueAt: due ? new Date(`${due}T23:59:00-03:00`) : undefined,
      assignToMe: f.get("assign") === "1",
      note: String(f.get("note") ?? ""),
    });
    return "Chamado atualizado.";
  });
}

export async function quickReplyAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("support.manage");
    await saveQuickReply(db, s.userId, String(f.get("title") ?? ""), String(f.get("body") ?? ""));
    return "Resposta rápida salva.";
  });
}

/* Site (CMS) */
export async function siteDraftAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("content.manage");
    const raw = JSON.parse(String(f.get("content") ?? "{}"));
    const v = await saveSiteDraft(db, s.userId, raw, String(f.get("note") ?? ""));
    return `Rascunho v${v} salvo. Publique para que entre no site.`;
  });
}

export async function sitePublishAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("content.manage");
    confirmed(f);
    const v = z.coerce.number().int().positive().parse(f.get("version"));
    await publishSiteVersion(db, s.userId, v);
    return `Versão v${v} publicada no site.`;
  });
}

/* Automações administrativas */
export async function adminRuleAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("operations.manage");
    const conditions: Condition[] = [];
    const cv = String(f.get("condValue") ?? "").trim();
    if (cv) conditions.push({ field: f.get("condField") === "usd" ? "usd" : "count", op: f.get("condOp") === "lte" ? "lte" : "gte", value: Number(cv.replace(",", ".")) });
    const input = {
      id: String(f.get("id") || "") || undefined,
      name: String(f.get("name") ?? ""),
      trigger: String(f.get("trigger")) as AdminTrigger,
      conditions,
      actions: f.getAll("actions").map(String) as ("notify_admins" | "log_alert")[],
      enabled: f.get("enabled") === "1",
    };
    if (f.get("op") === "simulate") {
      await assertAdminPermission(db, s.userId, "operations.read");
      const { id: _ignored, ...rest } = input;
      void _ignored;
      const r = await runRule(db, { ...rest, id: "00000000-0000-0000-0000-000000000000" }, new Date(), true);
      return r.detail;
    }
    await saveRule(db, s.userId, input);
    return input.enabled ? "Automação salva e ativa." : "Automação salva (pausada).";
  });
}

/* Crescimento */
export async function campaignAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("content.manage");
    const { saveCampaign } = await import("@/server/admin/growth");
    await saveCampaign(db, s.userId, {
      name: String(f.get("name") ?? ""), channel: String(f.get("channel") ?? ""), utmSource: String(f.get("utm_source") ?? ""),
      utmMedium: String(f.get("utm_medium") ?? ""), utmCampaign: String(f.get("utm_campaign") ?? ""), investmentCents: reais(f.get("investment") || "0"),
      status: String(f.get("status") ?? "active"),
    });
    return "Campanha criada.";
  });
}

export async function affiliateAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("content.manage");
    const { saveAffiliate } = await import("@/server/admin/growth");
    await saveAffiliate(db, s.userId, { name: String(f.get("name") ?? ""), email: String(f.get("email") ?? ""), code: String(f.get("code") ?? ""), commissionPct: Number(String(f.get("pct") ?? "0").replace(",", ".")) });
    return "Afiliado cadastrado. Link: https://appassessor.com.br/?ref=" + String(f.get("code") ?? "").trim().toUpperCase();
  });
}

export async function payoutAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("billing.manage");
    confirmed(f);
    const { decidePayout } = await import("@/server/admin/growth");
    const approve = f.get("decision") === "approve";
    await decidePayout(db, s.userId, z.string().uuid().parse(f.get("id")), approve);
    return approve ? "Comissão aprovada para pagamento manual (nenhum pagamento é feito automaticamente)." : "Comissão recusada.";
  });
}

/* IA — playground com dados fictícios (nenhuma ferramenta executada) */
export interface PlaygroundState extends FormState { result?: import("@/server/admin/playground").PlaygroundResult }
export async function playgroundAction(_: PlaygroundState, f: FormData): Promise<PlaygroundState> {
  try {
    const s = await requireAdminPermission("ai.manage");
    const { rateLimit } = await import("@/server/http");
    if (!(await rateLimit(`playground:${s.userId}`, 20, 3600))) return { error: "Limite de 20 testes por hora atingido." };
    const { runPlayground } = await import("@/server/admin/playground");
    const result = await runPlayground(db, s.userId, { instructions: String(f.get("instructions") ?? ""), message: String(f.get("message") ?? "") });
    return { ok: "Teste concluído (nada foi gravado na conta de nenhum cliente).", result };
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    return { error: "O modelo não respondeu. Verifique a chave do Gemini em Integrações." };
  }
}

/* Financeiro: custo manual (fatura real ou estimativa) */
export async function costEntryAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("billing.manage");
    const { addCostEntry } = await import("@/server/admin/finance");
    const currency = f.get("currency") === "USD" ? "USD" : "BRL";
    await addCostEntry(db, s.userId, {
      month: String(f.get("month") ?? ""), provider: String(f.get("provider") ?? ""), nature: f.get("nature") === "billed" ? "billed" : "estimated",
      amountCents: reais(f.get("amount")), currency,
      fxRateCents: currency === "USD" ? reais(f.get("fx")) : undefined, fxSource: String(f.get("fxSource") ?? ""), fxDate: String(f.get("fxDate") ?? "") || undefined,
      note: String(f.get("note") ?? ""),
    });
    return "Custo registrado.";
  });
}

/* Simulador: salvar cenário (projeção; só números validados) */
export async function saveSimulationAction(_: FormState, f: FormData): Promise<FormState> {
  return run(async () => {
    const s = await requireAdminPermission("billing.read");
    const name = z.string().trim().min(2, "Dê um nome ao cenário.").max(80).parse(f.get("name"));
    const raw = JSON.parse(String(f.get("params") ?? "{}")) as Record<string, unknown>;
    const params = z.record(z.string().regex(/^[a-zA-Z]{2,30}$/), z.number().finite().min(0).max(1e9)).parse(raw);
    if (Object.keys(params).length > 20) throw new DomainError("invalid", "Premissas demais.");
    await db.asService((q) => q.query("insert into admin_simulations (name, params, created_by) values ($1, $2, $3)", [name, JSON.stringify(params), s.userId]));
    return "Cenário salvo.";
  });
}
