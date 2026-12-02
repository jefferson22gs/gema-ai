import { connection, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isGoogleProduct, startGoogleOAuth } from "@/server/integrations/google/oauth";
import { rateLimit } from "@/server/http";
import { googleConfig } from "@/server/runtime";
import { integrationOn } from "@/server/admin/switches";
import { getSession } from "@/server/session";

export async function GET(req: Request) {
  await connection();
  const session = await getSession();
  const base = env.appUrl();
  if (!session) return NextResponse.redirect(new URL("/entrar", base));
  const cfg = (await integrationOn("google")) ? googleConfig() : null;
  if (!cfg) return NextResponse.redirect(new URL("/app/integracoes?google=nao_configurado", base));
  const product = new URL(req.url).searchParams.get("product");
  // Escopo incremental: cada produto (Agenda, Contatos, Gmail, Drive) pede só o próprio escopo quando o titular ativa.
  if (!isGoogleProduct(product)) return NextResponse.redirect(new URL("/app/integracoes?google=produto_invalido", base));
  if (!(await rateLimit(`oauth:start:${session.userId}`, 10))) return NextResponse.redirect(new URL("/app/integracoes?google=limite", base));
  const url = await startGoogleOAuth(db, cfg, session.userId, session.workspace.id, product);
  return NextResponse.redirect(url);
}
