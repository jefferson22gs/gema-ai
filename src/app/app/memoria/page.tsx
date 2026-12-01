import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Brain, Download, Pin, PinOff, Trash2 } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { Alert, Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea, buttonVariants } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/time";
import { MEMORY_CATEGORIES, MEMORY_LABEL, listMemories, type MemoryCategory } from "@/server/services/memories";
import { actorContext, requireSession } from "@/server/session";
import { addMemoryAction, clearMemoriesAction, deleteMemoryAction, editMemoryAction, pinMemoryAction } from "./actions";

export const metadata: Metadata = { title: "Memória" };

const SOURCE: Record<string, string> = { user: "escrita por você", ai_confirmed: "sugerida e confirmada", import: "importada" };

async function Content({ searchParams }: { searchParams: PageProps<"/app/memoria">["searchParams"] }) {
  const sp = await searchParams;
  const s = await requireSession();
  const ctx = actorContext(s);
  const cat = MEMORY_CATEGORIES.includes(sp.categoria as MemoryCategory) ? (sp.categoria as MemoryCategory) : undefined;
  const search = typeof sp.q === "string" ? sp.q : undefined;
  const { items, enabled } = await db.asUser(s.userId, async (q) => ({
    items: await listMemories({ q, ctx }, { category: cat, search }),
    enabled: (await q.query<{ on: boolean }>("select coalesce(memory_enabled, false) as on from user_preferences where user_id = $1", [s.userId]))[0]?.on ?? false,
  }));
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
      <div className="space-y-4">
        {!enabled ? (
          <Alert tone="warning" title="Memória desativada">
            O App Assessor não usa estas memórias nas conversas enquanto a memória estiver desligada. Ative em <Link className="underline" href="/app/configuracoes">Configurações</Link>.
          </Alert>
        ) : null}
        <form className="flex flex-wrap gap-2" method="get">
          <label className="sr-only" htmlFor="mq">Buscar memórias</label>
          <Input id="mq" name="q" defaultValue={search} placeholder="Buscar" className="h-9 w-48" />
          <label className="sr-only" htmlFor="mc">Categoria</label>
          <Select id="mc" name="categoria" defaultValue={cat ?? ""} className="h-9 w-40">
            <option value="">Todas</option>{MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{MEMORY_LABEL[c]}</option>)}
          </Select>
          <button className={buttonVariants({ variant: "secondary", size: "sm" })}>Filtrar</button>
          <a href="/api/memory/export" className={buttonVariants({ variant: "secondary", size: "sm", className: "ml-auto" })} download><Download />Exportar</a>
        </form>
        {items.length ? (
          <ul className="space-y-2">
            {items.map((m) => (
              <li key={m.id} className="rounded-xl border border-border bg-surface p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="break-words text-sm">{m.content}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-subtle">
                      <Badge>{MEMORY_LABEL[m.category]}</Badge>{m.pinned ? <Badge tone="gold">fixada</Badge> : null}
                      <span>{SOURCE[m.source]}</span>
                      <span>· {m.last_used_at ? `usada em ${formatDateTime(m.last_used_at, ctx.timezone)}` : "ainda não usada"}</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <form action={pinMemoryAction}>
                      <input type="hidden" name="id" value={m.id} /><input type="hidden" name="pinned" value={String(!m.pinned)} />
                      <button className="grid size-8 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-gold" aria-label={m.pinned ? "Desafixar" : "Fixar: sempre considerar"}>
                        {m.pinned ? <PinOff className="size-4" /> : <Pin className="size-4" />}
                      </button>
                    </form>
                    <form action={deleteMemoryAction}>
                      <input type="hidden" name="id" value={m.id} />
                      <button className="grid size-8 place-items-center rounded-md text-subtle hover:bg-surface-2 hover:text-danger" aria-label="Excluir memória"><Trash2 className="size-4" /></button>
                    </form>
                  </div>
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-gold">Corrigir</summary>
                  <div className="mt-2">
                    <ActionForm action={editMemoryAction} submitLabel="Salvar" resetOnSuccess={false}>
                      <input type="hidden" name="id" value={m.id} />
                      <Field label="Memória" htmlFor={`me-${m.id}`}><Textarea id={`me-${m.id}`} name="content" rows={2} maxLength={500} defaultValue={m.content} required /></Field>
                      <Field label="Categoria" htmlFor={`mc-${m.id}`}>
                        <Select id={`mc-${m.id}`} name="category" defaultValue={m.category}>{MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{MEMORY_LABEL[c]}</option>)}</Select>
                      </Field>
                    </ActionForm>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        ) : <Card><CardBody><EmptyState icon={<Brain />} title="Nenhuma memória" description="Ensine algo que o App Assessor deve lembrar, como “prefiro reuniões à tarde”." /></CardBody></Card>}
      </div>
      <div className="space-y-6">
        <Card>
          <CardHeader title="Ensinar algo ao App Assessor" description="Só você vê. Vale apenas neste workspace." />
          <CardBody>
            <ActionForm action={addMemoryAction} submitLabel="Salvar memória">
              <Field label="Categoria" htmlFor="mn-cat">
                <Select id="mn-cat" name="category" defaultValue="preference">{MEMORY_CATEGORIES.map((c) => <option key={c} value={c}>{MEMORY_LABEL[c]}</option>)}</Select>
              </Field>
              <Field label="O que lembrar" htmlFor="mn-content" hint="Nunca guarde senhas, cartões ou documentos."><Textarea id="mn-content" name="content" rows={3} maxLength={500} required /></Field>
            </ActionForm>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Esquecer tudo" description="Apaga todas as suas memórias deste workspace. Não pode ser desfeito." />
          <CardBody>
            <ActionForm action={clearMemoriesAction} submitLabel="Apagar memórias">
              <Field label="Digite ESQUECER para confirmar" htmlFor="mn-confirm"><Input id="mn-confirm" name="confirm" autoComplete="off" required /></Field>
            </ActionForm>
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

export default function MemoriaPage(props: PageProps<"/app/memoria">) {
  return (
    <>
      <PageHeader title="Memória" description="O que o App Assessor lembra sobre você: ver, corrigir, fixar, exportar ou apagar a qualquer momento." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content searchParams={props.searchParams} /></Suspense>
    </>
  );
}
