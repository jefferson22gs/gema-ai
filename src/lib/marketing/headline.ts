/**
 * Divide a headline no primeiro ponto final seguido de espaço: a 1ª frase fica branca e o resto em destaque.
 * Sem ponto, devolve tudo na 1ª parte. Usada pelo site e pela prévia do editor (mesma regra nos dois).
 */
export function splitHeadline(headline: string): [string, string | null] {
  const m = /^(.*?\.)\s+(\S[\s\S]*)$/.exec(headline.trim());
  return m ? [m[1], m[2]] : [headline.trim(), null];
}
