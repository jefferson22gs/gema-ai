import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Building2 } from "lucide-react";
import { ActionForm } from "@/components/app/action-form";
import { Badge, Card, CardBody, CardHeader, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from "@/components/ui/primitives";
import { formatCents } from "@/lib/money";
import { listAccounts } from "@/server/services/crm";
import { createAccountAction } from "../actions";
import { CrmTabs, loadCrm, memberName } from "../shared";

export const metadata: Metadata = { title: "Clientes e leads" };

async function Content({ searchParams }: { searchParams: PageProps<"/app/crm/clientes">["searchParams"] }) {
  const sp = await searchParams;
  const loaded = await loadCrm();
  if (!loaded.ok) return loaded.view;
  const { s, access, members, run } = loaded.c;
  const search = typeof sp.q === "string" ? sp.q : "";
  const kind = sp.tipo === "lead" || sp.tipo === "customer" ? sp.tipo : undefined;
  const accounts = await run((d) => listAccounts(d, { search, kind }));

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
      <Card>
        <CardHeader title="Clientes e leads" />
        <CardBody className="space-y-4">
          <form role="search" className="flex flex-wrap gap-2">
            <label htmlFor="acc-q" className="sr-only">Buscar por nome, empresa ou e-mail</label>
            <Input id="acc-q" name="q" defaultValue={search} placeholder="Buscar por nome, empresa ou e-mail" className="flex-1" />
            <label htmlFor="acc-kind" className="sr-only">Tipo</label>
            <Select id="acc-kind" name="tipo" defaultValue={kind ?? ""} className="w-36">
              <option value="">Todos</option><option value="lead">Leads</option><option value="customer">Clientes</option>
            </Select>
            <button className="h-10 rounded-lg border border-border-strong px-4 text-sm">Filtrar</button>
          </form>
          {accounts.length ? (
            <ul className="divide-y divide-border">
              {accounts.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-3 py-3 text-sm">
                  <span className="min-w-0">
                    <Link href={`/app/crm/clientes/${a.id}`} className="font-medium hover:text-gold">{a.name}</Link>
                    <Badge tone={a.kind === "customer" ? "success" : "gold"} className="ml-2">{a.kind === "customer" ? "cliente" : "lead"}</Badge>
                    <span className="block text-xs text-muted">
                      {[a.company, a.email, `responsável: ${memberName(members, a.responsible_id, s.userId)}`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs text-muted">
                    {a.open_opportunities} em aberto<span className="block tabular-nums text-fg">{formatCents(Number(a.open_cents))}</span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={<Building2 />} title={search || kind ? "Nada encontrado" : "Nenhum cliente ainda"}
              description={search || kind ? "Tente outra busca." : "Cadastre o primeiro cliente ou lead ao lado."} />
          )}
        </CardBody>
      </Card>

      {access.write ? (
        <Card>
          <CardHeader title="Novo cliente ou lead" />
          <CardBody>
            <ActionForm action={createAccountAction} submitLabel="Cadastrar">
              <input type="hidden" name="open" value="1" />
              <Field label="Nome" htmlFor="ac-name"><Input id="ac-name" name="name" required maxLength={160} /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Tipo" htmlFor="ac-kind"><Select id="ac-kind" name="kind"><option value="lead">Lead</option><option value="customer">Cliente</option></Select></Field>
                <Field label="Origem" htmlFor="ac-source"><Input id="ac-source" name="source" maxLength={60} placeholder="Indicação, site…" /></Field>
              </div>
              <Field label="Empresa" htmlFor="ac-company"><Input id="ac-company" name="company" maxLength={160} /></Field>
              <Field label="E-mail" htmlFor="ac-email"><Input id="ac-email" name="email" type="email" maxLength={254} /></Field>
              <Field label="Telefone" htmlFor="ac-phone"><Input id="ac-phone" name="phone" inputMode="tel" placeholder="(11) 99999-0000" /></Field>
              <Field label="CPF/CNPJ" htmlFor="ac-tax"><Input id="ac-tax" name="taxId" inputMode="numeric" /></Field>
              <Field label="Responsável" htmlFor="ac-resp">
                <Select id="ac-resp" name="responsibleId" defaultValue={s.userId}>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</Select>
              </Field>
              <Field label="Observações" htmlFor="ac-notes"><Textarea id="ac-notes" name="notes" rows={3} maxLength={4000} /></Field>
            </ActionForm>
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}

export default function ClientesPage(props: PageProps<"/app/crm/clientes">) {
  return (
    <>
      <PageHeader title="CRM" description="Pipeline de vendas, clientes e propostas da empresa." />
      <CrmTabs />
      <Suspense fallback={<Skeleton className="h-96" />}><Content searchParams={props.searchParams} /></Suspense>
    </>
  );
}
