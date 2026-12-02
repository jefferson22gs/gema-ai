import { db } from "@/lib/db";
import { CLIENT_FILTERS, listClientAccounts, type ClientFilter } from "@/server/admin/clients";
import { hasAdminPermission } from "@/server/admin/permissions";
import { toCsv } from "@/server/reports/formats";
import { getSession } from "@/server/session";

/** Exportação autorizada da lista de clientes (dados mascarados), auditada. Até 5.000 linhas. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return new Response("não autenticado", { status: 401 });
  if (!s.adminRole || !hasAdminPermission(s.adminRole, "active", "clients.read")) return new Response("sem permissão", { status: 403 });
  const url = new URL(req.url);
  const filter = (CLIENT_FILTERS as readonly string[]).includes(url.searchParams.get("filtro") ?? "") ? (url.searchParams.get("filtro") as ClientFilter) : "todos";
  const search = (url.searchParams.get("q") ?? "").slice(0, 80);
  const rows: (string | number | null)[][] = [];
  for (let page = 1; page <= 50; page++) {
    const r = await listClientAccounts(db, { filter, search, page, pageSize: 100 });
    rows.push(...r.rows.map((x) => [x.name, x.emailMasked, x.phoneMasked, x.status, x.createdAt.toISOString().slice(0, 10), x.workspaces, x.aiCalls30d, x.whatsappLinked ? "sim" : "não"]));
    if (page * 100 >= r.total) break;
  }
  await db.asService((q) => q.query(
    "insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.clients.exported', 'report', 'clients', $2)",
    [s.userId, JSON.stringify({ filter, rows: rows.length })],
  ));
  const csv = "﻿" + toCsv(["Nome", "E-mail (mascarado)", "Telefone (mascarado)", "Situação", "Cadastro", "Workspaces", "IA 30d", "WhatsApp"], rows);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="clientes-${filter}.csv"`,
      "cache-control": "no-store", "x-content-type-options": "nosniff",
    },
  });
}
