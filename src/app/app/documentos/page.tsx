import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FileText, Folder, FolderLock, Search } from "lucide-react";
import { DocEditForm, DocFolderManage, DocNewFolderForm, type FolderOption } from "@/components/app/doc-library";
import { DocumentActions, UploadDocument } from "@/components/app/documents-client";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Input, PageHeader, Skeleton, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { isConfigured } from "@/lib/env";
import { formatDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import {
  DOCUMENT_KIND_LABEL, DOCUMENT_KINDS, describeExpiry, expirySummary, folderTree, isDocumentKind, listFolders, listLibrary, searchDocuments,
  semanticSearchStatus, type LibraryDocument, type LibraryFilter,
} from "@/server/services/document-library";
import { myPermissions } from "@/server/services/members";
import { actorContext, requireSession } from "@/server/session";

export const metadata: Metadata = { title: "Documentos" };

const STATUS = { uploaded: "Enviado", extracting: "Extraindo", extracted: "Revisar extração", reviewed: "Revisado", failed: "Falha na extração" } as Record<string, string>;
const FILTERS: { key: string; value: LibraryFilter; label: string }[] = [
  { key: "", value: "all", label: "Todos" },
  { key: "vencendo", value: "expiring", label: "Vencendo" },
  { key: "vencidos", value: "expired", label: "Vencidos" },
  { key: "com-vencimento", value: "with_expiry", label: "Com vencimento" },
];
const KIND_OPTIONS = DOCUMENT_KINDS.map((k) => ({ value: k, label: DOCUMENT_KIND_LABEL[k] }));
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

function href(params: { pasta?: string; filtro?: string; q?: string }) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) sp.set(k, v);
  const s = sp.toString();
  return s ? `/app/documentos?${s}` : "/app/documentos";
}

function ExpiryBadge({ d }: { d: LibraryDocument }) {
  if (d.expiry.state === "none") return null;
  const date = d.expires_on ? d.expires_on.split("-").reverse().join("/") : "";
  const tone = d.expiry.state === "expired" ? "danger" : d.expiry.state === "expiring" ? "warning" : "neutral";
  return <Badge tone={tone}>{d.expiry.state === "ok" ? `Vence em ${date}` : `${describeExpiry(d.expiry.daysLeft)} · ${date}`}</Badge>;
}

async function Library({ searchParams }: { searchParams: PageProps<"/app/documentos">["searchParams"] }) {
  const sp = await searchParams;
  const s = await requireSession();
  const ctx = actorContext(s);
  const folderParam = one(sp.pasta);
  const folderId = folderParam === "sem-pasta" ? "none" : UUID_RE.test(folderParam) ? folderParam : null;
  const filterKey = one(sp.filtro);
  const filter = FILTERS.find((f) => f.key === filterKey)?.value ?? "all";
  const term = one(sp.q).slice(0, 80);
  const searching = term.trim().length >= 2;

  const { folders, docs, summary, perms } = await db.asUser(s.userId, async (q) => ({
    folders: await listFolders({ q, ctx }),
    docs: searching ? await searchDocuments({ q, ctx }, term) : await listLibrary({ q, ctx }, { folderId, filter }),
    summary: await expirySummary({ q, ctx }),
    perms: await myPermissions(q, ctx.workspaceId),
  }));
  // Sem leitura do módulo: a RLS mostra só os próprios documentos; avisamos para não parecer erro.
  const limitedRead = !(perms.documents ?? []).includes("read");
  const tree = folderTree(folders);
  const options: FolderOption[] = tree.map((f) => ({ id: f.id, name: f.name, depth: f.depth, visibility: f.visibility }));
  const current = folderId && folderId !== "none" ? folders.find((f) => f.id === folderId) : undefined;
  const canWrite = (perms.documents ?? []).includes("write");
  const shared = s.workspace.kind !== "personal";
  const storageReady = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
  const extractReady = isConfigured("gemini");
  const semantic = semanticSearchStatus();
  const keep = { pasta: folderParam || undefined, filtro: filterKey || undefined };

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr_18rem]">
      <aside className="space-y-4">
        <nav aria-label="Pastas" className="space-y-1">
          <Link href={href({ filtro: filterKey })} aria-current={!folderParam ? "page" : undefined}
            className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-sm", !folderParam ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}>
            <FileText className="size-4" aria-hidden />Todos os documentos
          </Link>
          <Link href={href({ pasta: "sem-pasta", filtro: filterKey })} aria-current={folderParam === "sem-pasta" ? "page" : undefined}
            className={cn("flex items-center gap-2 rounded-lg px-3 py-2 text-sm", folderParam === "sem-pasta" ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}>
            <Folder className="size-4" aria-hidden />Sem pasta
          </Link>
          {tree.map((f) => (
            <Link key={f.id} href={href({ pasta: f.id, filtro: filterKey })} aria-current={f.id === folderId ? "page" : undefined}
              style={{ paddingLeft: `${0.75 + f.depth * 0.9}rem` }}
              className={cn("flex items-center justify-between gap-2 rounded-lg py-2 pr-3 text-sm", f.id === folderId ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}>
              <span className="flex min-w-0 items-center gap-2">
                {f.visibility === "private" ? <FolderLock className="size-4 shrink-0" aria-label="Pasta privada" /> : <Folder className="size-4 shrink-0" aria-hidden />}
                <span className="truncate">{f.name}</span>
              </span>
              <span className="tabular-nums text-xs">{f.document_count}</span>
            </Link>
          ))}
        </nav>
        {current && (current.owner_id === s.userId || s.workspace.role === "owner" || s.workspace.role === "admin") ? (
          <DocFolderManage folder={{ id: current.id, name: current.name, visibility: current.visibility }} shared={shared} />
        ) : null}
        {canWrite ? (
          <Card>
            <CardHeader title="Nova pasta" />
            <CardBody><DocNewFolderForm folders={options} shared={shared} parentId={current?.id ?? null} /></CardBody>
          </Card>
        ) : null}
      </aside>

      <div className="min-w-0 space-y-4">
        <form role="search" action="/app/documentos" className="flex gap-2">
          {folderParam ? <input type="hidden" name="pasta" value={folderParam} /> : null}
          <label htmlFor="doc-q" className="sr-only">Buscar documentos</label>
          <Input id="doc-q" name="q" type="search" defaultValue={term} maxLength={80} placeholder="Buscar por nome, tipo ou conteúdo (ex.: seguro, CNH, contrato)" />
          <button type="submit" className={buttonVariants({ variant: "secondary" })}><Search aria-hidden />Buscar</button>
        </form>
        <p className="text-[11px] text-subtle">
          Busca textual em português (ignora acentos). {semantic.available ? "Busca semântica ativa." : <>Busca semântica não configurada.</>}
        </p>

        {!searching ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por vencimento">
            {FILTERS.map((f) => (
              <Link key={f.value} href={href({ ...keep, filtro: f.key || undefined })} aria-current={f.value === filter ? "page" : undefined}
                className={cn("rounded-full border px-3 py-1 text-xs", f.value === filter ? "border-gold bg-gold-soft text-gold" : "border-border text-muted hover:bg-surface-2")}>
                {f.label}
                {f.value === "expiring" && summary.expiring ? ` (${summary.expiring})` : ""}
                {f.value === "expired" && summary.expired ? ` (${summary.expired})` : ""}
              </Link>
            ))}
          </div>
        ) : null}

        {limitedRead ? (
          <Alert tone="warning" title="Acesso limitado">Seu papel não tem leitura do módulo Documentos neste workspace: você vê apenas os documentos que enviou.</Alert>
        ) : null}

        {summary.expired && filter !== "expired" && !searching ? (
          <Alert tone="danger" title={`${summary.expired} documento(s) vencido(s)`}>
            <Link href={href({ filtro: "vencidos" })} className="underline">Ver vencidos</Link> para renovar ou atualizar a data.
          </Alert>
        ) : null}

        <Card>
          <CardHeader
            title={searching ? `Resultados para “${term.trim()}”` : current ? current.name : folderParam === "sem-pasta" ? "Sem pasta" : "Seus documentos"}
            description={searching ? `${docs.length} resultado(s) que você tem permissão para ver.` : "Armazenamento privado. Links de acesso expiram em 60 segundos."}
            action={searching ? <Link href={href(keep)} className="text-xs text-gold hover:underline">Limpar busca</Link> : undefined}
          />
          <CardBody>
            {docs.length ? (
              <ul className="divide-y divide-border">
                {docs.map((d) => {
                  const folder = d.folder_id ? folders.find((f) => f.id === d.folder_id) : undefined;
                  const canEdit = d.owner_id === s.userId || (d.visibility === "workspace" && (s.workspace.role === "owner" || s.workspace.role === "admin"));
                  return (
                    <li key={d.id} className="py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{d.title ?? d.file_name}</p>
                          <p className="text-xs text-muted">
                            {d.title ? `${d.file_name} · ` : ""}{(d.size_bytes / 1024).toFixed(0)} KB · {formatDateTime(d.created_at, ctx.timezone)}
                            {folder ? ` · ${folder.name}` : ""}
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            <Badge>{isDocumentKind(d.kind) ? DOCUMENT_KIND_LABEL[d.kind] : d.kind}</Badge>
                            <ExpiryBadge d={d} />
                            {d.visibility === "workspace" && shared ? <Badge tone="gold">Compartilhado</Badge> : null}
                            {d.status !== "uploaded" ? <Badge tone={d.status === "failed" ? "danger" : d.status === "extracted" ? "warning" : "neutral"}>{STATUS[d.status] ?? d.status}</Badge> : null}
                          </div>
                        </div>
                        <DocumentActions id={d.id} canExtract={extractReady && d.mime_type !== "text/plain"} canDelete={d.owner_id === s.userId} />
                      </div>
                      {canEdit ? (
                        <DocEditForm
                          doc={{ id: d.id, title: d.title, kind: d.kind, folderId: d.folder_id, expiresOn: d.expires_on, alertDaysBefore: d.alert_days_before }}
                          folders={options}
                          kinds={KIND_OPTIONS}
                        />
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : searching ? (
              <EmptyState icon={<Search />} title="Nada encontrado" description="Tente outra palavra. A busca considera nome, tipo, etiquetas e o texto extraído dos documentos." />
            ) : filter !== "all" ? (
              <EmptyState icon={<FileText />} title="Nenhum documento neste filtro" description="Defina a data de vencimento em “Editar” para receber avisos antes de vencer." />
            ) : (
              <EmptyState icon={<FileText />} title="Nenhum documento" description="Envie contratos, garantias, CNH, seguros e boletos; defina o vencimento para ser avisado com antecedência." />
            )}
          </CardBody>
        </Card>
      </div>

      <div className="space-y-4">
        <Card className="h-fit">
          <CardHeader title="Enviar documento" description="Depois do envio, use “Editar” para escolher pasta, tipo e vencimento." />
          <CardBody className="space-y-3">
            {!storageReady ? <Alert tone="warning" title="Armazenamento: Não configurado">Defina SUPABASE_SERVICE_ROLE_KEY no servidor.</Alert> : null}
            <UploadDocument />
            <p className="text-[11px] text-subtle">Varredura antivírus não está ativa nesta versão; arquivos são validados por tipo e assinatura de conteúdo.</p>
          </CardBody>
        </Card>
        <Card className="h-fit">
          <CardHeader title="Busca semântica" />
          <CardBody>
            {semantic.available ? (
              <Alert tone="success">Ativa ({semantic.engine.model}).</Alert>
            ) : (
              <Alert tone="neutral" title="Busca semântica não configurada">
                Requer embeddings (GEMINI_API_KEY) e índice vetorial dos documentos. Enquanto isso, a busca textual funciona normalmente.
              </Alert>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export default function DocumentosPage(props: PageProps<"/app/documentos">) {
  return (
    <>
      <PageHeader title="Documentos" description="Pastas, vencimentos com aviso e busca em um cofre privado." />
      <Suspense fallback={<Skeleton className="h-96" />}><Library searchParams={props.searchParams} /></Suspense>
    </>
  );
}
