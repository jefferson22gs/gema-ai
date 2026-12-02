import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/**
 * Renova a sessão Supabase (cookies) e faz checagem OTIMISTA de acesso às áreas autenticadas.
 * A autorização real acontece no servidor (getSession + RLS); o proxy não é barreira de segurança.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const attribution = attributionFrom(request);
  if (!request.nextUrl.pathname.startsWith("/app") && !request.nextUrl.pathname.startsWith("/super-admin")) {
    if (attribution) response.cookies.set("aa_attr", attribution, { httpOnly: true, sameSite: "lax", secure: true, maxAge: 60 * 60 * 24 * 30, path: "/" });
    if (!request.nextUrl.pathname.startsWith("/entrar") && !request.nextUrl.pathname.startsWith("/cadastro") && !request.nextUrl.pathname.startsWith("/auth") && !request.nextUrl.pathname.startsWith("/convite")) return response;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  const path = request.nextUrl.pathname;
  const protectedArea = path.startsWith("/app") || path.startsWith("/super-admin");
  if (!data.user && protectedArea) {
    const login = request.nextUrl.clone();
    login.pathname = "/entrar";
    login.searchParams.set("next", path);
    return NextResponse.redirect(login);
  }
  // F1-07: com 2º fator ativo e sessão só com senha (aal1), pede o código antes de abrir o app.
  // Checagem otimista; a barreira real é getSession (devolve null sem aal2).
  if (data.user && protectedArea) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!aal || (aal.nextLevel === "aal2" && aal.currentLevel !== "aal2")) {
      const code = request.nextUrl.clone();
      code.pathname = "/entrar/codigo";
      code.search = "";
      code.searchParams.set("next", path);
      return NextResponse.redirect(code);
    }
  }
  return response;
}

/** UTM e código de indicação da URL de entrada (só formato seguro; primeiro toque não é sobrescrito sem UTM nova). */
function attributionFrom(request: NextRequest): string | null {
  const p = request.nextUrl.searchParams;
  const keys = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "ref"] as const;
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = p.get(k)?.trim();
    if (v && /^[a-z0-9_.-]{1,80}$/i.test(v)) out[k] = v;
  }
  if (!Object.keys(out).length) return null;
  out.landing = request.nextUrl.pathname.slice(0, 200);
  return JSON.stringify(out);
}

export const config = {
  matcher: ["/", "/planos", "/recursos", "/demo", "/como-funciona", "/app/:path*", "/super-admin/:path*", "/entrar", "/cadastro", "/auth/:path*", "/convite/:path*"],
};
