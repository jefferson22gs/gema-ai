/** Tipos de documento (DOC-02). Sem dependências de servidor: usado também por componentes cliente. */
export const DOCUMENT_KINDS = [
  "receipt", "invoice", "contract", "warranty", "driver_license", "id", "passport", "insurance", "vehicle", "tax", "health", "other",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  receipt: "Comprovante",
  invoice: "Boleto / fatura",
  contract: "Contrato",
  warranty: "Garantia",
  driver_license: "CNH",
  id: "Documento pessoal",
  passport: "Passaporte",
  insurance: "Seguro",
  vehicle: "Veículo (CRLV/IPVA)",
  tax: "Impostos",
  health: "Saúde",
  other: "Outro",
};

export function isDocumentKind(v: unknown): v is DocumentKind {
  return typeof v === "string" && (DOCUMENT_KINDS as readonly string[]).includes(v);
}
