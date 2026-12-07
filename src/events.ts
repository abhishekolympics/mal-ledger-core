import type { Currency } from './money.ts';

/** A day inside the replay window. Day 1 .. Day 6. */
export type Day = number;

type EventBase = {
  /** Event id from the stream, e.g. "E7". */
  id: string;
  /** The day the event was booked (the "Day N" written next to the event id). */
  bookingDay: Day;
  /** The day the money counts from for balances, fees and interest. */
  valueDay: Day;
  account: string;
  currency: Currency;
};

export type CreditEvent = EventBase & {
  type: 'CREDIT';
  amount: string;
  /** Post the credit as N near-equal entries (E10). */
  instalments?: number;
};

export type DebitEvent = EventBase & { type: 'DEBIT'; amount: string };

export type AuthorizationEvent = EventBase & { type: 'AUTHORIZATION'; authId: string; amount: string };

export type SettlementEvent = EventBase & { type: 'SETTLEMENT'; authId: string; amount: string };

export type ReversalEvent = EventBase & { type: 'REVERSAL'; reverses: string };

export type LedgerEvent = CreditEvent | DebitEvent | AuthorizationEvent | SettlementEvent | ReversalEvent;

export type AccountSpec = { id: string; currency: Currency; opening: string };
