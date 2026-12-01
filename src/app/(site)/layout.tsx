import Link from "next/link";
import { Logo } from "@/components/brand";
import { SITE_NAV } from "@/components/site/nav-links";
import { MobileNav } from "@/components/site/site-nav";
import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/primitives";

const FOOTER = [
  { title: "Produto", links: [["/recursos", "Funcionalidades"], ["/#assessores", "Assessores"], ["/#whatsapp", "WhatsApp"], ["/recursos#integracoes", "Open Finance"], ["/demo", "Demonstração"], ["/planos", "Planos"]] },
  { title: "Soluções", links: [["/#para-quem", "Pessoal"], ["/#familia", "Família"], ["/#para-quem", "Profissionais"], ["/#empresa", "Empresas"]] },
  { title: "Recursos", links: [["/como-funciona", "Como funciona"], ["/#perguntas", "Perguntas frequentes"], ["/#dispositivos", "Instalar no celular"]] },
  { title: "Institucional", links: [["/seguranca", "Segurança"], ["/privacidade", "Privacidade"], ["/termos", "Termos de uso"], ["/contato", "Contato e encarregado (DPO)"]] },
] as const;

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border/70 bg-bg/85 backdrop-blur">
        <div className="relative mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <span className="min-[420px]:hidden"><Logo compact /></span>
          <span className="hidden min-[420px]:inline-flex"><Logo /></span>
          <nav aria-label="Principal" className="hidden items-center gap-0.5 lg:flex">
            {SITE_NAV.map((n) => (
              <Link key={n.href} href={n.href} className="rounded-lg px-3 py-2 text-sm text-muted hover:text-fg">{n.label}</Link>
            ))}
          </nav>
          <div className="flex min-w-0 items-center gap-1">
            <ThemeToggle />
            <Link href="/entrar" className={buttonVariants({ variant: "ghost", size: "sm", className: "hidden sm:inline-flex" })}>Entrar</Link>
            <Link href="/cadastro" className={buttonVariants({ size: "sm", className: "whitespace-nowrap" })}>Criar conta</Link>
            <MobileNav />
          </div>
        </div>
      </header>
      <main id="conteudo" className="flex-1">{children}</main>
      <footer className="border-t border-border bg-bg-elevated">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-[1.4fr_repeat(4,1fr)]">
          <div>
            <Logo />
            <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">
              Organização financeira, agenda, tarefas, documentos, família e empresa num só lugar. Não é consultoria financeira regulamentada.
            </p>
          </div>
          {FOOTER.map((col) => (
            <div key={col.title}>
              <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-subtle">{col.title}</p>
              <ul className="space-y-2 text-sm text-muted">
                {col.links.map(([href, label]) => <li key={label}><Link href={href} className="hover:text-fg">{label}</Link></li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-6 text-xs text-subtle sm:px-6">
          <span>App Assessor · appassessor.com.br</span>
          <a href="https://codigobase.com.br/" className="hover:text-fg" rel="noopener">Desenvolvido pela Código Base</a>
        </div>
      </footer>
    </div>
  );
}
