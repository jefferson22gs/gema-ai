import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { clientIp, rateLimit } from "@/server/http";

/** "/app" ou "/app/<caminho>" só com caracteres de URL comuns (sem barra invertida, esquema ou host). */
const SAFE_NEXT = /^\/app(\/[\w\-/?=&%.]*)?$/;

/** Troca o código (confirmação de e-mail, OAuth Google, recuperação de senha) por sessão. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const nextParam = url.searchParams.get("next") ?? "/app";
  // Só caminhos internos conhecidos: "/app", "/app/..." (sem "//", sem barra invertida) ou a redefinição de senha.
  const next = (SAFE_NEXT.test(nextParam) && !nextParam.includes("//")) || nextParam === "/redefinir-senha" ? nextParam : "/app";
  const base = env.appUrl();
  if (!(await rateLimit(`auth-cb:${clientIp(req)}`, 30))) return NextResponse.redirect(new URL("/entrar?erro=muitas_tentativas", base));
  const supabase = await createSupabaseServerClient();
  if (!supabase || !code) return NextResponse.redirect(new URL("/entrar?erro=callback", base));
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return NextResponse.redirect(new URL("/entrar?erro=callback", base));
  return NextResponse.redirect(new URL(next, base));
}
