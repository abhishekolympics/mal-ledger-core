// Money is stored as an integer count of the currency's minor unit.
// AED has 2 decimal places (1 AED = 100 fils), BHD has 3 (1 BHD = 1000 fils).
// No floating point is used for any stored amount.

export type Currency = 'AED' | 'BHD';

/** Integer amount in the currency's minor unit. */
export type Minor = number;

export const DECIMALS: Readonly<Record<Currency, number>> = Object.freeze({ AED: 2, BHD: 3 });

export function unitsPerMajor(ccy: Currency): number {
  return 10 ** DECIMALS[ccy];
}

/** "1,200.00" (AED) -> 120000. Refuses more decimals than the currency allows. */
export function parseAmount(text: string, ccy: Currency): Minor {
  const clean = text.replace(/,/g, '').trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(clean);
  if (!m) throw new Error(`Not an amount: "${text}"`);
  const [, sign, whole, frac = ''] = m;
  const dp = DECIMALS[ccy];
  if (frac.length > dp) {
    throw new Error(`"${text}" has ${frac.length} decimals; ${ccy} allows ${dp}`);
  }
  const minor = Number(whole) * unitsPerMajor(ccy) + Number(frac.padEnd(dp, '0') || '0');
  if (!Number.isSafeInteger(minor)) throw new Error(`Amount too large: "${text}"`);
  return sign ? -minor : minor;
}

/** 120000 (AED) -> "1,200.00"; -37000 -> "-370.00"; 3334 (BHD) -> "3.334". */
export function formatAmount(minor: Minor, ccy: Currency): string {
  const dp = DECIMALS[ccy];
  const per = unitsPerMajor(ccy);
  const abs = Math.abs(minor);
  const whole = String(Math.floor(abs / per)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = String(abs % per).padStart(dp, '0');
  return `${minor < 0 ? '-' : ''}${whole}.${frac}`;
}

/**
 * Exact integer division rounded to the nearest whole minor unit, halves away
 * from zero. Uses BigInt so there is no floating-point step at all.
 * Example: 41500 fils * 4 / 10000 = 16.6 -> 17 fils.
 */
export function divideRoundHalfUp(numerator: number, denominator: number): number {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw new Error(`divideRoundHalfUp needs safe integers and a positive denominator`);
  }
  const n = BigInt(Math.abs(numerator));
  const d = BigInt(denominator);
  const q = n / d;
  const r = n % d;
  const rounded = 2n * r >= d ? q + 1n : q;
  return Number(numerator < 0 ? -rounded : rounded);
}

/**
 * Split a positive total into `parts` amounts that differ by at most one minor
 * unit and add up exactly to the total. Leftover minor units go to the LAST
 * parts (same convention as a loan whose final instalment absorbs rounding).
 * Example: BHD 10.000 in 3 -> 3.333, 3.333, 3.334.
 */
export function splitEvenly(total: Minor, parts: number): Minor[] {
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('splitEvenly needs a positive integer total');
  if (!Number.isInteger(parts) || parts < 1) throw new Error('splitEvenly needs at least one part');
  const base = Math.floor(total / parts);
  const leftover = total - base * parts;
  return Array.from({ length: parts }, (_, i) => base + (i >= parts - leftover ? 1 : 0));
}
