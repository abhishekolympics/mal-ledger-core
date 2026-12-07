// Drives a stream through the ledger, one end-of-day cycle at a time.
//
// The stream is replayed in the order given. "Cycle" = the day being processed.
// When an event's booking day is later than the current cycle, the current day is
// closed first (end-of-day fees), then the next one, until the cycle catches up.
// An event whose booking day is EARLIER than the current cycle (E10) is a late
// arrival: it is posted in the current cycle, with its own value day.

import { Ledger, type AuthState, type FeeAssessment, type InterestResult, type Outcome, type Warning } from './ledger.ts';
import { WINDOW_FIRST_DAY, WINDOW_LAST_DAY } from './rules.ts';
import { ACCOUNTS, EVENTS } from './stream.ts';
import type { AccountSpec, Day, LedgerEvent } from './events.ts';
import type { Minor } from './money.ts';

export type AccountDay = Readonly<{ account: string; closing: Minor; available: Minor }>;

export type DayReport = Readonly<{
  day: Day;
  /** Closing ledger balance of this day after its end-of-day fees, as known at this point. */
  accounts: readonly AccountDay[];
  events: readonly Outcome[];
  fees: readonly FeeAssessment[];
  auths: readonly AuthState[];
  errors: readonly Outcome[];
  warnings: readonly Warning[];
}>;

export type ReplayResult = Readonly<{
  ledger: Ledger;
  days: readonly DayReport[];
  interest: readonly InterestResult[];
}>;

export type ReplayHooks = {
  /** Called at the end of each day, after its events and before its fees. */
  beforeEndOfDay?: (day: Day, ledger: Ledger) => void;
};

export function replay(
  events: readonly LedgerEvent[] = EVENTS,
  accounts: readonly AccountSpec[] = ACCOUNTS,
  hooks: ReplayHooks = {},
): ReplayResult {
  const ledger = new Ledger(accounts);
  const days: DayReport[] = [];
  let cycle: Day = WINDOW_FIRST_DAY;

  const closeDay = () => {
    hooks.beforeEndOfDay?.(cycle, ledger);
    const fees = ledger.assessOverdraftFees(cycle);
    const day = cycle;
    const events = ledger.outcomes().filter((o) => o.cycle === day);
    days.push(Object.freeze({
      day,
      accounts: ledger.accountIds().map((account) =>
        Object.freeze({ account, closing: ledger.balance(account, day), available: ledger.available(account, day) })),
      events,
      fees,
      auths: ledger.authStates(),
      errors: events.filter((o) => o.status === 'REJECTED'),
      warnings: ledger.warnings().filter((w) => w.cycle === day),
    }));
    cycle++;
  };

  for (const ev of events) {
    if (ev.bookingDay > WINDOW_LAST_DAY) throw new Error(`${ev.id} is booked after the window ends`);
    while (ev.bookingDay > cycle) closeDay();
    ledger.apply(ev, cycle);
  }
  while (cycle <= WINDOW_LAST_DAY) closeDay();

  const interest = ledger.capitalizeInterest(WINDOW_LAST_DAY);
  return Object.freeze({ ledger, days: Object.freeze(days), interest: Object.freeze(interest) });
}
