import "server-only";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { DomainError } from "./context";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
}

export function errorResponse(e: unknown) {
  if (e instanceof DomainError) {
    const status = { not_found: 404, invalid: 422, conflict: 409, forbidden: 403, limit: 429, not_configured: 503 }[e.code];
    return json({ error: e.message, code: e.code, details: e.details }, status);
  }
  console.error("[api] erro inesperado", e instanceof Error ? e.message : e);
  return json({ error: "Erro interno." }, 500);
}

/** IP real atrás do Cloudflare/Vercel. */
export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") ?? req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
}

/** Rate limit por janela fixa no Postgres (compartilhado entre instâncias serverless). */
export async function rateLimit(bucket: string, max: number, windowSeconds = 60): Promise<boolean> {
  try {
    const [row] = await db.asService((q) => q.query<{ ok: boolean }>("select public.rate_limit_hit($1, $2, $3) as ok", [bucket, windowSeconds, max]));
    return row.ok;
  } catch {
    // Banco indisponível: por padrão a requisição segue (não derruba login/webhooks num incidente).
    // RATE_LIMIT_FAIL_CLOSED=true recusa em vez de liberar — escolha do operador durante ataque de força bruta.
    return process.env.RATE_LIMIT_FAIL_CLOSED?.trim() !== "true";
  }
}

/** Anti-CSRF para mutações via fetch: exige Origin do próprio app. */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function readRawBody(req: Request, maxBytes = 1_000_000): Promise<string | null> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > maxBytes) return null;
  const text = await req.text();
  return Buffer.byteLength(text) > maxBytes ? null : text;
}

/**
 * Proteção de webhooks públicos (SEC-03): teto de volume por IP e, separado, de FALHAS de assinatura por IP.
 * Provedor legítimo nunca chega perto dos limites; quem tenta adivinhar assinatura/segredo é cortado cedo.
 */
export async function webhookAllowed(req: Request, provider: string): Promise<boolean> {
  const ip = clientIp(req);
  if (!(await rateLimit(`wh:${provider}:${ip}`, 600))) return false;
  // Cheque leve (sem incrementar): só bloqueia se este IP já acumulou falhas recentes.
  return rateLimitPeek(`wh-fail:${provider}:${ip}`, 20, 600);
}

/** Registra uma falha de assinatura do IP (contador de 10 min). */
export async function webhookFailed(req: Request, provider: string): Promise<void> {
  await rateLimit(`wh-fail:${provider}:${clientIp(req)}`, 1_000_000, 600);
}

/** Consulta o contador sem incrementar. */
async function rateLimitPeek(bucket: string, max: number, windowSeconds: number): Promise<boolean> {
  try {
    const rows = await db.asService((q) => q.query<{ count: number }>(
      "select count from rate_limits where bucket = $1 and window_start = to_timestamp(floor(extract(epoch from now()) / $2) * $2)",
      [bucket, windowSeconds],
    ));
    return (rows[0]?.count ?? 0) < max;
  } catch {
    return true;
  }
}
