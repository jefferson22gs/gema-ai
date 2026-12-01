import { BrandMark, Logo } from "@/components/brand";

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.1fr]">
      <div className="flex flex-col px-4 py-8 sm:px-10">
        <Logo />
        <main id="conteudo" className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">{children}</main>
      </div>
      <aside aria-hidden className="brand-surface relative hidden overflow-hidden lg:block">
        <div className="absolute -right-24 top-1/4 size-[520px] rounded-full bg-[var(--brand-primary)]/25 blur-3xl" />
        <div className="absolute -bottom-32 left-10 size-80 rounded-full bg-[var(--brand-green)]/15 blur-3xl" />
        <div className="relative flex h-full flex-col justify-between p-12">
          <BrandMark className="size-12 text-white" />
          <div>
            <p className="max-w-md text-3xl font-semibold leading-tight tracking-tight text-white">
              Seu assessor pessoal, financeiro e empresarial, <span className="text-[var(--brand-mint)]">sempre com você.</span>
            </p>
            <p className="mt-4 max-w-sm text-sm text-[#BFD3FF]">Agenda, finanças, tarefas e documentos organizados por um assessor executivo de IA.</p>
          </div>
        </div>
      </aside>
    </div>
  );
}
