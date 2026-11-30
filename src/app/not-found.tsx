import type { Metadata } from "next";
import Link from "next/link";
import { BrandMark } from "@/components/brand";
import { buttonVariants } from "@/components/ui/primitives";

export const metadata: Metadata = { title: "Página não encontrada", robots: { index: false } };

export default function NotFound() {
  return (
    <main id="conteudo" className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <BrandMark className="size-12" />
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">Erro 404</p>
      <h1 className="text-2xl font-semibold tracking-tight">Página não encontrada</h1>
      <p className="text-sm text-muted">O endereço pode ter mudado ou não existe mais. Nenhum dado seu foi afetado.</p>
      <div className="mt-2 flex flex-wrap justify-center gap-3">
        <Link href="/" className={buttonVariants({ variant: "secondary" })}>Página inicial</Link>
        <Link href="/app" className={buttonVariants({})}>Abrir painel</Link>
      </div>
    </main>
  );
}
