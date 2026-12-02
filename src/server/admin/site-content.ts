import { z } from "zod";
import type { Database } from "@/lib/db/types";
import { DomainError } from "@/server/context";
import { assertAdminPermission } from "./permissions";

/**
 * CMS estruturado da landing page (V7 §18). Só TEXTO e URLs validados: nenhum HTML ou script é aceito (o site renderiza
 * como texto do React, escapado). Preço NÃO é editável aqui: vem do plano oficial. Versões: rascunho → publicado →
 * arquivado; restaurar cria um rascunho a partir de qualquer versão.
 */
const text = (max: number) => z.string().trim().max(max).refine((v) => !/[<>]/.test(v), "Use só texto (sem < ou >).");
const safeUrl = z.string().trim().max(300).refine((v) => v === "" || v.startsWith("/") || /^https:\/\/[^\s"'<>]+$/.test(v), "Use um caminho do site (/...) ou endereço https://");

export const SECTION_IDS = ["hero", "whatsapp", "assessores", "funcionalidades", "familia_empresa", "seguranca", "plano", "faq"] as const;

export const siteContentSchema = z.object({
  hero: z.object({ eyebrow: text(60), headline: text(120).refine((v) => v.length >= 10, "Headline curta demais."), subheadline: text(300), primaryCta: text(40), secondaryCta: text(40) }),
  sections: z.array(z.object({ id: z.enum(SECTION_IDS), visible: z.boolean() })).length(SECTION_IDS.length)
    .refine((s) => new Set(s.map((x) => x.id)).size === SECTION_IDS.length, "Seções duplicadas.")
    .refine((s) => s.find((x) => x.id === "hero")?.visible !== false, "A abertura (hero) não pode ser ocultada."),
  banner: z.object({ enabled: z.boolean(), text: text(140), href: safeUrl }),
  faq: z.array(z.object({ q: text(160).refine((v) => v.length >= 5), a: text(800).refine((v) => v.length >= 5) })).max(40),
  seo: z.object({ title: text(80), description: text(170), ogImage: safeUrl }),
  social: z.object({ instagram: safeUrl, linkedin: safeUrl, youtube: safeUrl, email: z.string().trim().max(120).refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "E-mail inválido.") }),
  footerNote: text(240),
});
export type SiteContent = z.infer<typeof siteContentSchema>;

export const DEFAULT_SITE_CONTENT: SiteContent = {
  hero: {
    eyebrow: "Sua nova equipe de assessores inteligentes",
    headline: "Sua vida mais leve. Sua rotina sob controle.",
    subheadline: "Uma equipe de inteligência artificial para organizar finanças, compromissos, tarefas, documentos, família e empresa. Você pede do seu jeito; o App Assessor registra, confere e pede sua confirmação quando importa.",
    primaryCta: "Quero meu assessor inteligente",
    secondaryCta: "Ver demonstração",
  },
  sections: SECTION_IDS.map((id) => ({ id, visible: true })),
  banner: { enabled: false, text: "", href: "" },
  faq: [],
  seo: { title: "App Assessor | Seu assessor pessoal e financeiro com inteligência artificial", description: "Organize finanças, agenda, tarefas, documentos, família e empresa com o App Assessor, uma equipe de assessores com inteligência artificial.", ogImage: "" },
  social: { instagram: "", linkedin: "", youtube: "", email: "" },
  footerNote: "",
};

/** Conteúdo publicado (ou o padrão do código, se nunca houve publicação). Falha de leitura ⇒ padrão, nunca quebra o site. */
export async function publishedSiteContent(db: Database): Promise<{ content: SiteContent; version: number | null }> {
  try {
    const [r] = await db.asService((q) => q.query<{ content: unknown; version: number }>("select content, version from site_content_versions where status = 'published'"));
    if (!r) return { content: DEFAULT_SITE_CONTENT, version: null };
    const parsed = siteContentSchema.safeParse(r.content);
    return parsed.success ? { content: parsed.data, version: r.version } : { content: DEFAULT_SITE_CONTENT, version: null };
  } catch {
    return { content: DEFAULT_SITE_CONTENT, version: null };
  }
}

export async function siteVersions(db: Database) {
  return db.asService((q) => q.query<{ id: number; version: number; status: string; note: string | null; created_at: Date; published_at: Date | null; content: SiteContent }>(
    "select id, version, status, note, created_at, published_at, content from site_content_versions order by version desc limit 30",
  ));
}

export async function saveSiteDraft(db: Database, actorId: string, raw: unknown, note: string): Promise<number> {
  await assertAdminPermission(db, actorId, "content.manage");
  const parsed = siteContentSchema.safeParse(raw);
  if (!parsed.success) throw new DomainError("invalid", parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 3).join("; "));
  return db.asService(async (q) => {
    await q.query("update site_content_versions set status = 'archived' where status = 'draft'");
    const [{ v }] = await q.query<{ v: number }>("select coalesce(max(version), 0) + 1 as v from site_content_versions");
    await q.query("insert into site_content_versions (version, status, content, note, created_by) values ($1, 'draft', $2, $3, $4)", [v, JSON.stringify(parsed.data), note.slice(0, 300) || null, actorId]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'admin.site.draft_saved', 'site_content', $2)", [actorId, String(v)]);
    return v;
  });
}

/** Publica uma versão (rascunho ou antiga = restaurar). A anterior publicada vira arquivada. */
export async function publishSiteVersion(db: Database, actorId: string, version: number): Promise<void> {
  await assertAdminPermission(db, actorId, "content.manage");
  await db.asService(async (q) => {
    const [row] = await q.query<{ content: unknown }>("select content from site_content_versions where version = $1", [version]);
    if (!row) throw new DomainError("not_found", "Versão não encontrada.");
    if (!siteContentSchema.safeParse(row.content).success) throw new DomainError("invalid", "Esta versão tem conteúdo inválido e não pode ser publicada.");
    await q.query("update site_content_versions set status = 'archived' where status = 'published'");
    await q.query("update site_content_versions set status = 'published', published_at = now(), published_by = $2 where version = $1", [version, actorId]);
    await q.query("insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id) values ($1, 'admin', 'admin.site.published', 'site_content', $2)", [actorId, String(version)]);
  });
}
