import { db } from "@/lib/db";
import { formatCents } from "@/lib/money";
import { saasFinance } from "@/server/admin/finance";
import { hasAdminPermission } from "@/server/admin/permissions";
import { toCsv, toPdf, toXlsx, type PdfLine, type XlsxCell } from "@/server/reports/formats";
import { getSession } from "@/server/session";

/** Relatório financeiro do negócio (agregados, sem dados de assinantes), auditado. */
export async function GET(req: Request) {
  const s = await getSession();
  if (!s) return new Response("não autenticado", { status: 401 });
  if (!s.adminRole || !hasAdminPermission(s.adminRole, "active", "billing.read")) return new Response("sem permissão", { status: 403 });
  const fmt = new URL(req.url).searchParams.get("formato");
  if (fmt !== "csv" && fmt !== "xlsx" && fmt !== "pdf") return new Response("formato inválido", { status: 400 });
  const f = await saasFinance(db);
  const opt = (v: number | null, money = true) => (v === null ? "sem dados" : money ? formatCents(v) : String(v));
  const rows: [string, string][] = [
    ["MRR", formatCents(f.mrrCents)], ["ARR", formatCents(f.arrCents)], ["Receita recebida", formatCents(f.receivedCents)],
    ["Receita prevista", formatCents(f.expectedCents)], ["Inadimplência", formatCents(f.overdueCents)], ["Reembolsos", formatCents(f.refundedCents)],
    ["Custos totais", formatCents(f.totalCostCents)], ["Resultado do mês", formatCents(f.netCents)], ["ARPU", opt(f.arpuCents)],
    ["Churn mensal (%)", f.churnPct === null ? "sem dados" : String(f.churnPct)], ["LTV", opt(f.ltvCents)], ["CAC", opt(f.cacCents)],
    ["Ponto de equilíbrio (assinantes)", opt(f.breakEvenSubscribers, false)], ["Assinantes pagantes", String(f.payingSubscribers)],
  ];
  await db.asService((q) => q.query(
    "insert into audit_logs (actor_id, actor_type, action, resource_type, resource_id, metadata) values ($1, 'admin', 'admin.finance.exported', 'report', 'finance', $2)",
    [s.userId, JSON.stringify({ format: fmt, month: f.month })],
  ));
  const name = `financeiro-app-assessor-${f.month}`;
  const headers = (type: string, ext: string) => ({
    "content-type": type, "content-disposition": `attachment; filename="${name}.${ext}"`, "cache-control": "no-store", "x-content-type-options": "nosniff",
  });
  if (fmt === "csv") {
    const csv = "﻿" + toCsv(["Indicador", "Valor"], rows) + "\n" + toCsv(["Provedor", "Estimado", "Faturado"], f.byProvider.map((p) => [p.provider, formatCents(p.estimatedCents), formatCents(p.billedCents)]));
    return new Response(csv, { headers: headers("text/csv; charset=utf-8", "csv") });
  }
  if (fmt === "xlsx") {
    const body = toXlsx([
      { name: "Indicadores", rows: [["Indicador", "Valor"], ...rows] as XlsxCell[][] },
      { name: "Custos", rows: [["Provedor", "Estimado", "Faturado"], ...f.byProvider.map((p) => [p.provider, { money: p.estimatedCents }, { money: p.billedCents }])] as XlsxCell[][] },
    ]);
    return new Response(new Uint8Array(body), { headers: headers("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx") });
  }
  const lines: PdfLine[] = [
    { text: `Mês de referência: ${f.month}`, size: 10 },
    ...rows.map(([k, v]) => ({ text: `${k}: ${v}` })),
    { text: " " }, { text: "Custos por provedor", bold: true },
    ...f.byProvider.map((p) => ({ text: `${p.provider}: estimado ${formatCents(p.estimatedCents)} · faturado ${formatCents(p.billedCents)}` })),
  ];
  const pdf = toPdf("Financeiro App Assessor", lines, "Estimativa gerencial — não é demonstração contábil. Código Base.");
  return new Response(new Uint8Array(pdf), { headers: headers("application/pdf", "pdf") });
}
