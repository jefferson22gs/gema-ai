import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ShoppingCart } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { ShoppingList } from "@/components/app/shopping-list";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Skeleton } from "@/components/ui/primitives";
import { db } from "@/lib/db";
import { cn } from "@/lib/utils";
import { myPermissions } from "@/server/services/members";
import { listShoppingItems, listShoppingLists } from "@/server/services/shopping";
import { actorContext, requireSession } from "@/server/session";
import { createListAction } from "./actions";

export const metadata: Metadata = { title: "Compras" };

async function Content({ searchParams }: { searchParams: PageProps<"/app/compras">["searchParams"] }) {
  const sp = await searchParams;
  const s = await requireSession();
  const ctx = actorContext(s);
  const { lists, perms } = await db.asUser(s.userId, async (q) => ({ lists: await listShoppingLists({ q, ctx }), perms: await myPermissions(q, ctx.workspaceId) }));
  const current = lists.find((l) => l.id === sp.lista) ?? lists[0];
  const items = current ? await db.asUser(s.userId, (q) => listShoppingItems({ q, ctx }, current.id)) : [];
  // Mesmo módulo que a RLS usa (app.shopping_list_access → módulo shopping).
  const canWriteModule = perms.shopping?.includes("write") ?? false;
  const isAdmin = perms.members?.includes("manage") ?? false;

  return (
    <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
      <div className="space-y-4">
        <nav aria-label="Listas" className="space-y-1">
          {lists.map((l) => (
            <Link key={l.id} href={`?lista=${l.id}`} aria-current={l.id === current?.id ? "page" : undefined}
              className={cn("flex items-center justify-between rounded-lg px-3 py-2 text-sm", l.id === current?.id ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2")}>
              <span className="truncate">{l.name}{l.visibility === "private" ? <Badge className="ml-2">privada</Badge> : null}</span>
              <span className="tabular-nums text-xs">{l.open_count}</span>
            </Link>
          ))}
        </nav>
        {canWriteModule ? (
          <Card>
            <CardHeader title="Nova lista" />
            <CardBody>
              <ActionForm action={createListAction} submitLabel="Criar">
                <Field label="Nome" htmlFor="ln"><Input id="ln" name="name" required maxLength={80} placeholder="Mercado, Farmácia…" /></Field>
                {s.workspace.kind !== "personal" ? (
                  <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="private" className="accent-[var(--gold)]" />Só para mim (não compartilhar)</label>
                ) : null}
              </ActionForm>
            </CardBody>
          </Card>
        ) : null}
      </div>
      {current ? (
        <Card>
          <CardHeader title={current.name} description={current.visibility === "workspace" && s.workspace.kind !== "personal" ? "Compartilhada com o workspace: todos veem e marcam em tempo de compra." : undefined} />
          <CardBody>
            <ShoppingList
              listId={current.id}
              canEdit={current.owner_id === s.userId || (current.visibility === "workspace" && canWriteModule)}
              canArchive={current.owner_id === s.userId || (current.visibility === "workspace" && isAdmin)}
              items={items.map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, unit: i.unit, category: i.category, checked: !!i.checked_at, by: i.checked_by_name }))}
            />
          </CardBody>
        </Card>
      ) : (
        <Card><CardBody><EmptyState icon={<ShoppingCart />} title="Nenhuma lista" description="Crie uma lista ou peça ao assistente: “adiciona leite e pão na lista do mercado”." /></CardBody></Card>
      )}
    </div>
  );
}

export default function ComprasPage(props: PageProps<"/app/compras">) {
  return (
    <>
      <PageHeader title="Compras" description="Listas compartilhadas com a família: quem compra marca, todos veem." />
      <Suspense fallback={<Skeleton className="h-96" />}><Content searchParams={props.searchParams} /></Suspense>
    </>
  );
}
