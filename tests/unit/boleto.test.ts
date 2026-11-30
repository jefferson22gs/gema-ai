import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { dueDateFromFactor, findAmountCents, findBoletos, findDueDate, formatDigitableLine, mod10, mod11Arrecadacao, mod11Bancario, parseDigitableLine } from "@/server/finance/boleto";
import { extractPdfText } from "@/lib/pdf-text";

// Linhas SINTÉTICAS geradas para teste (campo livre fictício, DVs calculados pelo algoritmo FEBRABAN).
// Não correspondem a cobranças reais de ninguém.
const BANC_001 = "00190000090000000000000000000174216560000015990"; // banco 001, fator 1656, R$ 159,90
const BANC_341 = "34191234546789012345767890123457137370000010000"; // banco 341, fator 3737, R$ 100,00
const BANC_SEM_VALOR = "23799876504321098765743210987657800000000000000"; // fator 0000 e valor zero
const ARR_MOD10 = "836400000011234500010009000000000000000000010009"; // id valor 6 (mód. 10), R$ 123,45
const ARR_MOD11 = "818800000009879000000006000000000000000000000051"; // id valor 8 (mód. 11), R$ 87,90
const ARR_REFERENCIA = "827700000009050011111114111111111113111111111113"; // id valor 7: referência, não dinheiro

const flip = (line: string, i: number) => line.slice(0, i) + String((Number(line[i]) + 1) % 10) + line.slice(i + 1);

describe("módulos FEBRABAN", () => {
  it("módulo 10 (pesos 2,1 com soma de dígitos)", () => {
    expect(mod10("001900000")).toBe(9);
    expect(mod10("0000000000")).toBe(0);
    expect(mod10("341912345")).toBe(4);
  });
  it("módulo 11 bancário: 0/10/11 viram 1", () => {
    expect(mod11Bancario("0019165600000159900000000000000000000000017")).toBe(2);
    expect(mod11Bancario("3419373700000100001234567890123456789012345")).toBe(1);
  });
  it("módulo 11 arrecadação: resto 0/1 ⇒ 0", () => {
    expect(mod11Arrecadacao("81880000000")).toBe(9);
    expect(mod11Arrecadacao("00000000000")).toBe(0);
  });
});

describe("linha digitável bancária (47)", () => {
  it("decodifica banco, valor e vencimento (fator no ciclo novo, a partir de 22/02/2025)", () => {
    const r = parseDigitableLine("00190.00009 00000.000000 00000.000174 2 16560000015990", "2026-11-30");
    expect(r).toEqual({
      ok: true,
      boleto: {
        kind: "bancario", digitableLine: BANC_001, barcode: "00192165600000159900000000000000000000000017",
        bankCode: "001", amountCents: 15_990, dueDate: "2026-12-10",
      },
    });
  });

  it("o fator reinicia em 2025: vale a data mais próxima da referência", () => {
    expect(dueDateFromFactor(1000, "2025-02-20")).toBe("2025-02-22");
    expect(dueDateFromFactor(1000, "2000-06-01")).toBe("2000-07-03");
    expect(dueDateFromFactor(9999, "2025-02-01")).toBe("2025-02-21");
    expect(dueDateFromFactor(0, "2026-01-01")).toBeNull();
    const old = parseDigitableLine(BANC_341, "2007-12-01");
    expect(old.ok && old.boleto.dueDate).toBe("2007-12-31");
    expect(old.ok && old.boleto.amountCents).toBe(10_000);
  });

  it("sem fator e sem valor ⇒ null (o titular informa na confirmação)", () => {
    const r = parseDigitableLine(BANC_SEM_VALOR, "2026-11-30");
    expect(r.ok && r.boleto).toMatchObject({ bankCode: "237", amountCents: null, dueDate: null });
  });

  it("qualquer dígito alterado é recusado pelo DV do campo ou geral", () => {
    expect(parseDigitableLine(flip(BANC_001, 3), "2026-11-30")).toEqual({ ok: false, error: "Dígito verificador do campo 1 não confere." });
    expect(parseDigitableLine(flip(BANC_001, 12), "2026-11-30")).toEqual({ ok: false, error: "Dígito verificador do campo 2 não confere." });
    expect(parseDigitableLine(flip(BANC_001, 25), "2026-11-30")).toEqual({ ok: false, error: "Dígito verificador do campo 3 não confere." });
    // Valor adulterado (campo 5 não tem DV próprio): pego pelo DV geral.
    expect(parseDigitableLine(flip(BANC_001, 46), "2026-11-30")).toEqual({ ok: false, error: "Dígito verificador geral não confere." });
    for (let i = 0; i < 47; i++) expect(parseDigitableLine(flip(BANC_001, i), "2026-11-30").ok).toBe(false);
  });

  it("tamanho e prefixo inválidos", () => {
    expect(parseDigitableLine("123", "2026-11-30").ok).toBe(false);
    expect(parseDigitableLine(`8${BANC_001.slice(1)}`, "2026-11-30")).toEqual({ ok: false, error: "Linha de 47 dígitos não pode começar com 8." });
  });
});

describe("linha de arrecadação (48)", () => {
  it("módulo 10 (id 6) e módulo 11 (id 8) com valor em reais", () => {
    const a = parseDigitableLine(ARR_MOD10, "2026-11-30");
    expect(a.ok && a.boleto).toMatchObject({ kind: "arrecadacao", amountCents: 12_345, dueDate: null, bankCode: null, barcode: "83640000001234500010000000000000000000001000" });
    const b = parseDigitableLine("81880000000-9 87900000000-6 00000000000-0 00000000005-1", "2026-11-30");
    expect(b.ok && b.boleto).toMatchObject({ digitableLine: ARR_MOD11, amountCents: 8_790 });
  });
  it("id 7/9 é valor de referência: não vira dinheiro", () => {
    const r = parseDigitableLine(ARR_REFERENCIA, "2026-11-30");
    expect(r.ok && r.boleto.amountCents).toBeNull();
  });
  it("DV de bloco ou geral errado é recusado", () => {
    expect(parseDigitableLine(flip(ARR_MOD10, 11), "2026-11-30")).toEqual({ ok: false, error: "Dígito verificador do bloco 1 não confere." });
    for (let i = 0; i < 48; i++) expect(parseDigitableLine(flip(ARR_MOD11, i), "2026-11-30").ok).toBe(false);
  });
});

describe("busca em texto livre", () => {
  it("acha linhas válidas formatadas no meio do texto e ignora números com DV errado", () => {
    const text = `Olá! Sua fatura chegou.\nLinha digitável: ${formatDigitableLine(BANC_001)}\nPedido 1234567890 · CPF 529.982.247-25\nOutra: ${formatDigitableLine(flip(BANC_341, 5))}\nConta de luz: ${formatDigitableLine(ARR_MOD10)}`;
    const found = findBoletos(text, "2026-11-30");
    expect(found.map((b) => b.digitableLine)).toEqual([BANC_001, ARR_MOD10]);
  });
  it("a mesma linha repetida conta uma vez", () => {
    expect(findBoletos(`${BANC_001}\n${BANC_001}`, "2026-11-30")).toHaveLength(1);
  });
  it("valor e vencimento do texto (fallback)", () => {
    expect(findAmountCents("Valor do documento: R$ 1.234,56")).toBe(123_456);
    expect(findAmountCents("Total a pagar R$ 89,90")).toBe(8_990);
    expect(findAmountCents("sem valor")).toBeNull();
    expect(findDueDate("Vencimento: 15/12/2026")).toBe("2026-12-15");
    expect(findDueDate("Vence em 31/02/2026")).toBeNull();
  });
});

describe("texto de PDF (anexo de boleto)", () => {
  const pdf = (content: string) => {
    const stream = deflateSync(Buffer.from(content, "latin1"));
    return new Uint8Array(Buffer.concat([
      Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
      stream,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]));
  };
  it("extrai strings de BT/ET de stream FlateDecode e acha o boleto", () => {
    const bytes = pdf(`BT /F1 10 Tf (Vencimento: 10/12/2026) Tj ET\nBT [(${formatDigitableLine(BANC_001).slice(0, 20)}) -120 (${formatDigitableLine(BANC_001).slice(20)})] TJ ET`);
    const text = extractPdfText(bytes);
    expect(text).toContain("Vencimento: 10/12/2026");
    expect(findBoletos(text, "2026-11-30").map((b) => b.digitableLine)).toEqual([BANC_001]);
  });
  it("não-PDF ou stream corrompido devolve vazio sem lançar", () => {
    expect(extractPdfText(new Uint8Array(Buffer.from("texto")))).toBe("");
    expect(extractPdfText(new Uint8Array(Buffer.from("%PDF-1.4\n<< /Filter /FlateDecode >>\nstream\nlixo\nendstream", "latin1")))).toBe("");
  });
});
