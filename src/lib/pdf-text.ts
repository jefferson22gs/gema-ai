import { inflateSync } from "node:zlib";

/**
 * Extração de texto MÍNIMA e best-effort de PDF (sem dependência externa): percorre os streams de conteúdo,
 * descomprime FlateDecode e junta as strings literais dos operadores de texto (`(...) Tj`, `[...] TJ`).
 * Não interpreta fontes CID/hex — PDFs assim devolvem pouco ou nada, e o chamador trata como "não encontrado".
 * Uso: localizar linha digitável de boleto (validada depois por dígito verificador), nunca exibir o texto.
 */
export function extractPdfText(bytes: Uint8Array, maxChars = 200_000): string {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.subarray(0, 4).toString("latin1") !== "%PDF") return "";
  const out: string[] = [];
  let total = 0;
  let pos = 0;
  while (total < maxChars) {
    const s = buf.indexOf("stream", pos, "latin1");
    if (s < 0) break;
    // "endstream" também contém "stream": pular ocorrências precedidas de "end".
    if (s >= 3 && buf.subarray(s - 3, s).toString("latin1") === "end") { pos = s + 6; continue; }
    let start = s + 6;
    if (buf[start] === 0x0d) start++;
    if (buf[start] === 0x0a) start++;
    const end = buf.indexOf("endstream", start, "latin1");
    if (end < 0) break;
    const dict = buf.subarray(Math.max(0, s - 300), s).toString("latin1");
    const raw = buf.subarray(start, end);
    let content: Buffer | null = raw;
    if (/\/FlateDecode/.test(dict.slice(dict.lastIndexOf("<<")))) {
      try { content = inflateSync(raw); } catch { content = null; }
    }
    if (content) {
      const text = textOperators(content.toString("latin1"));
      if (text) { out.push(text); total += text.length; }
    }
    pos = end + 9;
  }
  return out.join("\n").slice(0, maxChars);
}

/** Strings literais dentro de blocos BT…ET. */
function textOperators(content: string): string {
  const parts: string[] = [];
  const blocks = content.match(/BT[\s\S]*?ET/g) ?? [];
  for (const block of blocks) {
    const strings = block.match(/\((?:\\.|[^\\)])*\)/g) ?? [];
    parts.push(strings.map((str) => unescapePdf(str.slice(1, -1))).join(""));
  }
  return parts.join("\n");
}

function unescapePdf(s: string): string {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c: string) => {
    if (/^[0-7]+$/.test(c)) return String.fromCharCode(parseInt(c, 8));
    return ({ n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" } as Record<string, string>)[c] ?? c;
  });
}
