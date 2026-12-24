/** "1.5" with 9 decimals becomes "1500000000". Null when it isn't an amount. */
export function toUnits(text: string, decimals: number): string | null {
  const match = /^(\d*)(?:[.,](\d*))?$/.exec(text.trim());
  if (!match || !(match[1] || match[2])) return null;
  const [, whole, fraction = ""] = match;
  if (fraction.length > decimals) return null;
  const units = BigInt((whole || "0") + fraction.padEnd(decimals, "0"));
  return units > 0n && units < 2n ** 64n ? units.toString() : null;
}

export function fromUnits(units: string, decimals: number): string {
  const digits = units.padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}
