"use client";

import { useActionState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { createFolderAction, deleteFolderAction, renameFolderAction, updateDocumentAction } from "@/app/app/documentos/actions";
import type { ActionState } from "@/app/app/actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui/primitives";

function Msg({ s }: { s: ActionState }) {
  return (
    <div aria-live="polite">
      {s.error ? <Alert tone="danger">{s.error}</Alert> : null}
      {s.ok && s.message ? <p className="text-xs text-success">{s.message}</p> : null}
    </div>
  );
}

export interface FolderOption {
  id: string;
  name: string;
  depth: number;
  visibility: "private" | "workspace";
}

function FolderSelect({ id, name, folders, defaultValue, emptyLabel }: { id: string; name: string; folders: FolderOption[]; defaultValue?: string | null; emptyLabel: string }) {
  return (
    <Select id={id} name={name} defaultValue={defaultValue ?? ""}>
      <option value="">{emptyLabel}</option>
      {folders.map((f) => (
        <option key={f.id} value={f.id}>{`${"— ".repeat(f.depth)}${f.name}${f.visibility === "private" ? " (privada)" : ""}`}</option>
      ))}
    </Select>
  );
}

export function DocNewFolderForm({ folders, shared, parentId }: { folders: FolderOption[]; shared: boolean; parentId?: string | null }) {
  const [state, action, pending] = useActionState(createFolderAction, {});
  return (
    <form action={action} className="space-y-3" key={state.ok ? folders.length : "form"}>
      <Field label="Nome da pasta" htmlFor="df-name"><Input id="df-name" name="name" required maxLength={80} placeholder="Casa, Carro, Saúde…" /></Field>
      <Field label="Dentro de" htmlFor="df-parent"><FolderSelect id="df-parent" name="parentId" folders={folders} defaultValue={parentId} emptyLabel="Raiz" /></Field>
      {shared ? (
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" name="shared" className="accent-[var(--gold)]" />
          Compartilhar com o workspace
        </label>
      ) : null}
      <Msg s={state} />
      <Button type="submit" size="sm" disabled={pending}>{pending ? "Criando…" : "Criar pasta"}</Button>
    </form>
  );
}

export function DocFolderManage({ folder, shared }: { folder: { id: string; name: string; visibility: "private" | "workspace" }; shared: boolean }) {
  const [rs, rename, renaming] = useActionState(renameFolderAction, {});
  const [ds, remove, removing] = useActionState(deleteFolderAction, {});
  return (
    <details className="rounded-lg border border-border px-3 py-2">
      <summary className="flex cursor-pointer items-center gap-1 text-xs text-muted"><Pencil className="size-3.5" aria-hidden />Editar pasta</summary>
      <form action={rename} className="mt-3 space-y-2">
        <input type="hidden" name="id" value={folder.id} />
        <Field label="Nome" htmlFor={`fr-${folder.id}`}><Input id={`fr-${folder.id}`} name="name" defaultValue={folder.name} required maxLength={80} /></Field>
        {shared ? (
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" name="shared" defaultChecked={folder.visibility === "workspace"} className="accent-[var(--gold)]" />
            Compartilhada com o workspace
          </label>
        ) : null}
        <Msg s={rs} />
        <Button type="submit" size="sm" variant="secondary" disabled={renaming}>Salvar</Button>
      </form>
      <form
        action={remove}
        className="mt-3"
        onSubmit={(e) => { if (!confirm("Excluir a pasta? Os documentos não são apagados: voltam para “Sem pasta”.")) e.preventDefault(); }}
      >
        <input type="hidden" name="id" value={folder.id} />
        <button className="flex items-center gap-1 text-xs text-subtle hover:text-danger" disabled={removing}><Trash2 className="size-3.5" aria-hidden />Excluir pasta</button>
        <Msg s={ds} />
      </form>
    </details>
  );
}

export interface DocEditValues {
  id: string;
  title: string | null;
  kind: string;
  folderId: string | null;
  expiresOn: string | null;
  alertDaysBefore: number | null;
}

export function DocEditForm({ doc, folders, kinds }: { doc: DocEditValues; folders: FolderOption[]; kinds: { value: string; label: string }[] }) {
  const [state, action, pending] = useActionState(updateDocumentAction, {});
  const p = `de-${doc.id}`;
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-gold hover:underline">Editar tipo, pasta e vencimento</summary>
      <form action={action} className="mt-3 grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2">
        <input type="hidden" name="id" value={doc.id} />
        <Field label="Título (opcional)" htmlFor={`${p}-title`}><Input id={`${p}-title`} name="title" defaultValue={doc.title ?? ""} maxLength={120} /></Field>
        <Field label="Tipo" htmlFor={`${p}-kind`}>
          <Select id={`${p}-kind`} name="kind" defaultValue={doc.kind}>
            {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </Select>
        </Field>
        <Field label="Pasta" htmlFor={`${p}-folder`}><FolderSelect id={`${p}-folder`} name="folderId" folders={folders} defaultValue={doc.folderId} emptyLabel="Sem pasta" /></Field>
        <Field label="Vencimento" htmlFor={`${p}-exp`} hint="Deixe em branco se não vence."><Input id={`${p}-exp`} name="expiresOn" type="date" defaultValue={doc.expiresOn ?? ""} /></Field>
        <Field label="Avisar quantos dias antes" htmlFor={`${p}-alert`}>
          <Input id={`${p}-alert`} name="alertDays" type="number" min={0} max={365} inputMode="numeric" defaultValue={doc.alertDaysBefore ?? 30} />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-xs text-muted">
          <input type="checkbox" name="noAlert" defaultChecked={doc.alertDaysBefore === null} className="accent-[var(--gold)]" />
          Não avisar
        </label>
        <div className="sm:col-span-2">
          <Msg s={state} />
          <Button type="submit" size="sm" disabled={pending}>{pending ? "Salvando…" : "Salvar"}</Button>
        </div>
      </form>
    </details>
  );
}
