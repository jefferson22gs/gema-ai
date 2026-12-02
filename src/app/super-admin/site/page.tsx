import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionForm } from "@/components/admin/action-form";
import { SiteEditor } from "@/components/admin/site-editor";
import { EmptyHint, Section, StateBadge } from "@/components/admin/ui";
import { Alert, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { hasAdminPermission } from "@/server/admin/permissions";
import { auditAdminView } from "@/server/admin/queries";
import { DEFAULT_SITE_CONTENT, publishedSiteContent, siteVersions } from "@/server/admin/site-content";
import { listPublicPlans } from "@/server/billing/plans";
import { requireAdminPermission } from "@/server/session";
import { sitePublishAction } from "../occ-actions";

export const metadata: Metadata = { title: "Editor da landing page" };
const STATUS: Record<string, string> = { draft: "Rascunho", published: "Publicada", archived: "Arquivada" };

async function Editor() {
  const s = await requireAdminPermission("content.read");
  await auditAdminView(s.userId, "site");
  const canManage = hasAdminPermission(s.adminRole ?? "", "active", "content.manage");
  const [versions, published, plans] = await Promise.all([siteVersions(db), publishedSiteContent(db), db.asService((q) => listPublicPlans(q))]);
  const draft = versions.find((v) => v.status === "draft");
  const plan = plans.find((p) => p.highlight) ?? plans[0];
  const priceLabel = plan ? `${formatCents(plan.price_cents)}/mês` : "sem plano público";
  return (
    <div className="space-y-6">
      <Alert tone="neutral" title={published.version ? `No ar: versão v${published.version}` : "No ar: conteúdo padrão do código"}>
        {draft ? `Há um rascunho (v${draft.version}) ainda não publicado. ` : ""}Salvar cria um rascunho; o site só muda ao publicar. Qualquer versão pode ser restaurada.
      </Alert>
      {canManage ? <SiteEditor initial={draft?.content ?? published.content ?? DEFAULT_SITE_CONTENT} priceLabel={priceLabel} /> : <p className="text-sm text-subtle">Seu perfil só consulta.</p>}
      <Section tour="site-versions" title="Versões" description="Publicar troca o site imediatamente. Restaurar = publicar uma versão antiga.">
        {versions.length ? (
          <ul className="divide-y divide-border text-sm">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex items-center gap-2"><strong>v{v.version}</strong><StateBadge state={v.status === "published" ? "ok" : v.status === "draft" ? "validation" : "unknown"} label={STATUS[v.status]} /><span className="text-xs text-subtle">{new Date(v.created_at).toLocaleString("pt-BR")}{v.note ? ` · ${v.note}` : ""}</span></span>
                {canManage && v.status !== "published" ? (
                  <ActionForm action={sitePublishAction} submit={v.status === "draft" ? "Publicar" : "Restaurar e publicar"} confirm="Isto altera o site público." className="flex flex-wrap items-end gap-2">
                    <input type="hidden" name="version" value={v.version} />
                  </ActionForm>
                ) : null}
              </li>
            ))}
          </ul>
        ) : <EmptyHint title="Nenhuma versão ainda">Salve o primeiro rascunho acima.</EmptyHint>}
      </Section>
    </div>
  );
}

export default function Site() {
  return <Suspense fallback={<Skeleton className="h-96" />}><Editor /></Suspense>;
}
