import type { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db/types";
import { drainStorageDeletions } from "@/server/services/storage-cleanup";
import { asUser, createTestDb, createUser } from "./harness";
import { pgliteDatabase } from "../support/pglite-db";

/** HML-02 #7: apagar a linha de `documents` (direto ou em cascata) agenda a remoção do objeto no bucket. */
let pg: PGlite;
let db: Database;
let u: { id: string; personalWorkspaceId: string };

const doc = (ws: string, owner: string, path: string) =>
  pg.query("insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind) values ($1, $2, $3, 'a.pdf', 'application/pdf', 10, 'other')", [ws, owner, path]);

beforeAll(async () => {
  pg = await createTestDb();
  db = pgliteDatabase(pg);
  u = await createUser(pg, "storage@x.test");
});

describe("fila de remoção do Storage", () => {
  it("cascata de workspace enfileira os objetos; drenagem remove, retenta falha e não repete sucesso", async () => {
    const ws = await asUser(pg, u.id, async (tx) => (await tx.query<{ id: string }>("select public.create_workspace('Temporário', 'business') as id")).rows[0].id);
    await doc(ws, u.id, `${ws}/${u.id}/a.pdf`);
    await doc(ws, u.id, `${ws}/${u.id}/b.pdf`);
    await pg.query("delete from workspaces where id = $1", [ws]);
    const queued = (await pg.query<{ path: string }>("select path from storage_deletions where done_at is null order by path")).rows.map((r) => r.path);
    expect(queued).toEqual([`${ws}/${u.id}/a.pdf`, `${ws}/${u.id}/b.pdf`]);

    const removed: string[] = [];
    let failOnce = true;
    const remove = async (p: string) => {
      if (p.endsWith("b.pdf") && failOnce) { failOnce = false; throw new Error("storage indisponível"); }
      removed.push(p);
    };
    expect(await drainStorageDeletions(db, remove)).toEqual({ removed: 1, failed: 1 });
    const [b] = (await pg.query<{ attempts: number; last_error: string }>("select attempts, last_error from storage_deletions where path like '%b.pdf'")).rows;
    expect(b).toMatchObject({ attempts: 1, last_error: "storage indisponível" });

    expect(await drainStorageDeletions(db, remove)).toEqual({ removed: 1, failed: 0 });
    expect(await drainStorageDeletions(db, remove)).toEqual({ removed: 0, failed: 0 });
    expect(removed.sort()).toEqual([`${ws}/${u.id}/a.pdf`, `${ws}/${u.id}/b.pdf`]);
  });

  it("revisão HML-02: linha apontando para o caminho de OUTRO titular é recusada (nem lê, nem apaga objeto alheio)", async () => {
    const victim = await createUser(pg, "vitima@x.test");
    const attacker = await createUser(pg, "atacante@x.test");
    const victimPath = `${victim.personalWorkspaceId}/${victim.id}/segredo.pdf`;
    await expect(asUser(pg, attacker.id, (tx) => tx.query(
      "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind) values ($1, $2, $3, 'x.pdf', 'application/pdf', 1, 'other')",
      [attacker.personalWorkspaceId, attacker.id, victimPath],
    ))).rejects.toThrow(/documents_storage_path_tenant/);
    // Caminho do próprio titular continua aceito.
    await asUser(pg, attacker.id, (tx) => tx.query(
      "insert into documents (workspace_id, owner_id, storage_path, file_name, mime_type, size_bytes, kind) values ($1, $2, $3, 'x.pdf', 'application/pdf', 1, 'other')",
      [attacker.personalWorkspaceId, attacker.id, `${attacker.personalWorkspaceId}/${attacker.id}/meu.pdf`],
    ));
  });

  it("usuário comum não lê nem escreve a fila (dados de outros titulares)", async () => {
    await expect(asUser(pg, u.id, (tx) => tx.query("select * from storage_deletions"))).rejects.toThrow(/permission denied/);
    await expect(asUser(pg, u.id, (tx) => tx.query("insert into storage_deletions (path, reason) values ('x', 'y')"))).rejects.toThrow(/permission denied/);
  });

  it("exclusão da conta (cascata via auth.users) também enfileira os arquivos do titular", async () => {
    const leaving = await createUser(pg, "saindo@x.test");
    await doc(leaving.personalWorkspaceId, leaving.id, `${leaving.personalWorkspaceId}/${leaving.id}/pessoal.pdf`);
    await pg.query("delete from auth.users where id = $1", [leaving.id]);
    expect((await pg.query("select 1 from documents where storage_path like '%pessoal.pdf'")).rows).toHaveLength(0);
    const r = (await pg.query("select 1 from storage_deletions where path like '%pessoal.pdf' and done_at is null")).rows;
    expect(r).toHaveLength(1);
  });
});
