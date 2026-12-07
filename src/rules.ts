// Every rule constant lives here. NUMBERS.md explains each value.
import type { Currency } from './money.ts';

/** The replay window: Day 1 through Day 6. */
export const WINDOW_FIRST_DAY = 1;
export const WINDOW_LAST_DAY = 6;

/**
 * Overdraft fee per account per day with a negative closing balance.
 * The brief gives AED 25.00. It gives no fee for BHD accounts, so none is set:
 * a negative BHD day raises a FEE_NOT_CONFIGURED warning instead of guessing an amount.
 */
export const OVERDRAFT_FEE: Readonly<Partial<Record<Currency, string>>> = Object.freeze({ AED: '25.00' });

/** Daily interest 0.04% = 4 / 10,000, kept as an integer ratio so no float is ever used. */
export const DAILY_INTEREST = Object.freeze({ numerator: 4, denominator: 10_000 });
