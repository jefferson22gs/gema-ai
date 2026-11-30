import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser } from "./harness";

/** Advisor do Supabase: funções security definer de usuário logado não podem ser chamadas pelo visitante (anon). */
let pg: PGlite;
beforeAll(async () => { pg = await createTestDb(); });

const canExec = async (role: string, signature: string) =>
  (await pg.query<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [role, signature])).rows[0].ok;

describe("grants de funções", () => {
  it.each([
    "public.cancel_execution_plan(uuid)",
    "public.create_workspace(text, text)",
    "public.member_effective_permissions(uuid, uuid)",
    "public.register_shared_expense(uuid, uuid, text, bigint, date, text, jsonb, uuid, text)",
    "public.set_member_permissions(uuid, uuid, jsonb)",
  ])("%s: anon não executa, authenticated executa", async (sig) => {
    expect(await canExec("anon", sig)).toBe(false);
    expect(await canExec("authenticated", sig)).toBe(true);
  });

  it("agenda pública continua acessível ao visitante (AG-02)", async () => {
    const pub = (await pg.query<{ sig: string }>(
      "select p.oid::regprocedure::text as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('booking_page_public', 'booking_busy_public', 'book_slot', 'cancel_booking')",
    )).rows;
    expect(pub.length).toBeGreaterThanOrEqual(4);
    for (const { sig } of pub) expect(await canExec("anon", sig), sig).toBe(true);
  });

  it("usuário logado segue criando workspace", async () => {
    const u = await createUser(pg, "grants@x.test");
    const id = await asUser(pg, u.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Equipe', 'business') as id")).rows[0].id);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
