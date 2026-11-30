/** Fronteira decimal do PSP. Nunca soma reais em ponto flutuante. */
export function decimalToCents(value: string | number): number {
  const raw = String(value);
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) throw new Error("Valor monetário inválido do provedor.");
  const [whole, fraction = ""] = raw.split(".");
  const cents = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  if (cents > BigInt(100_000_000_000)) throw new Error("Valor monetário fora do limite.");
  return Number(cents);
}

export function centsToDecimal(cents: number): number {
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > 100_000_000_000) throw new Error("Centavos inválidos.");
  const n = BigInt(cents);
  // Apenas serialização JSON: a aritmética e o round-trip permanecem em inteiros.
  const decimal = Number(`${n / BigInt(100)}.${String(n % BigInt(100)).padStart(2, "0")}`);
  if (decimalToCents(decimal) !== cents) throw new Error("Valor não representável.");
  return decimal;
}
