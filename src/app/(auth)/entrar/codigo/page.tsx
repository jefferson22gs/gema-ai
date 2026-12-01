import type { Metadata } from "next";
import { Suspense } from "react";
import { MfaCodeForm } from "@/components/auth/auth-forms";

export const metadata: Metadata = { title: "Verificação em duas etapas", robots: { index: false } };

async function Form({ searchParams }: { searchParams: PageProps<"/entrar/codigo">["searchParams"] }) {
  const sp = await searchParams;
  return <MfaCodeForm next={typeof sp.next === "string" ? sp.next : undefined} />;
}

export default function CodigoPage(props: PageProps<"/entrar/codigo">) {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Verificação em duas etapas</h1>
      <p className="mb-8 mt-1 text-sm text-muted">Abra o aplicativo autenticador e digite o código atual do App Assessor.</p>
      <Suspense fallback={<MfaCodeForm />}>
        <Form searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}
