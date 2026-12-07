// The ledger core. Everything it stores is append-only:
//   entries  - money that moved (credits, debits, settlements, reversals, fees, interest)
//   holds    - money reserved by approved authorizations (+ to place, - to release)
//   outcomes - what happened to every event, including rejections and declines
//   warnings - things that were accepted but need a human to look at them
// Nothing is ever updated or deleted. Balances and authorization states are
// always computed from these lists, never stored.

import { parseAmount, formatAmount, splitEvenly, divideRoundHalfUp, type Currency, type Minor } from './money.ts';
import { WINDOW_FIRST_DAY, OVERDRAFT_FEE, DAILY_INTEREST } from './rules.ts';
import type { AccountSpec, Day, LedgerEvent, AuthorizationEvent, SettlementEvent, ReversalEvent, CreditEvent, DebitEvent } from './events.ts';

export type EntryKind = 'CREDIT' | 'DEBIT' | 'SETTLEMENT' | 'REVERSAL' | 'OVERDRAFT_FEE' | 'INTEREST';

export type Entry = Readonly<{
  seq: number;
  entryId: string;
  eventId: string;
  account: string;
  kind: EntryKind;
  /** Signed minor units: credit +, debit -. */
  amount: Minor;
  valueDay: Day;
  /** The end-of-day cycle during which the entry was written. */
  cycle: Day;
  authId?: string;
  /** For a reversal: the entry it cancels. */
  reverses?: string;
  /** For an overdraft fee: the day whose negative closing balance it charges. */
  forDay?: Day;
  /** For an overdraft fee: that day's closing balance when the fee was assessed. */
  basis?: Minor;
}>;

export type HoldEntry = Readonly<{
  seq: number;
  eventId: string;
  authId: string;
  account: string;
  /** + when a hold is placed, - when it is released. */
  amount: Minor;
  cycle: Day;
}>;

export type OutcomeStatus = 'POSTED' | 'APPROVED' | 'DECLINED' | 'REJECTED';

export type Outcome = Readonly<{
  seq: number;
  eventId: string;
  eventType: LedgerEvent['type'];
  account: string;
  cycle: Day;
  status: OutcomeStatus;
  /** Machine-readable reason for DECLINED / REJECTED. */
  code?: string;
  authId?: string;
  /** Requested amount, for authorizations (kept even when declined, since no hold exists then). */
  amount?: Minor;
  detail: string;
}>;

export type Warning = Readonly<{ seq: number; eventId: string; cycle: Day; code: string; detail: string }>;

export type AuthState = Readonly<{
  authId: string;
  account: string;
  status: 'ACTIVE' | 'SETTLED' | 'DECLINED';
  authorized: Minor;
  settled?: Minor;
  released?: Minor;
  activeHold: Minor;
  detail: string;
}>;

export type FeeAssessment = Readonly<{ account: string; forDay: Day; cycle: Day; closingBefore: Minor; fee: Minor; entryId: string }>;

export type InterestAccrual = Readonly<{ day: Day; closing: Minor; accrual: Minor }>;
export type InterestResult = Readonly<{ account: string; accruals: readonly InterestAccrual[]; total: Minor; entryId?: string }>;

type AccountInfo = { currency: Currency; opening: Minor };

export class Ledger {
  readonly #accounts = new Map<string, AccountInfo>();
  readonly #entries: Entry[] = [];
  readonly #holds: HoldEntry[] = [];
  readonly #outcomes: Outcome[] = [];
  readonly #warnings: Warning[] = [];
  readonly #seenEventIds = new Set<string>();
  #seq = 0;

  constructor(accounts: readonly AccountSpec[]) {
    for (const a of accounts) {
      this.#accounts.set(a.id, { currency: a.currency, opening: parseAmount(a.opening, a.currency) });
    }
  }

  // ------------------------------------------------------------------ reads

  accountIds(): string[] {
    return [...this.#accounts.keys()];
  }

  currencyOf(account: string): Currency {
    const info = this.#accounts.get(account);
    if (!info) throw new Error(`Unknown account ${account}`);
    return info.currency;
  }

  fmt(account: string, minor: Minor): string {
    return formatAmount(minor, this.currencyOf(account));
  }

  /** Copies of the append-only lists. The arrays and every item in them are frozen. */
  entries(): readonly Entry[] { return Object.freeze([...this.#entries]); }
  holds(): readonly HoldEntry[] { return Object.freeze([...this.#holds]); }
  outcomes(): readonly Outcome[] { return Object.freeze([...this.#outcomes]); }
  warnings(): readonly Warning[] { return Object.freeze([...this.#warnings]); }

  /** Closing ledger balance of a day: opening + every entry with valueDay <= day. Holds never count. */
  balance(account: string, day: Day): Minor {
    const info = this.#accounts.get(account);
    if (!info) throw new Error(`Unknown account ${account}`);
    let total = info.opening;
    for (const e of this.#entries) if (e.account === account && e.valueDay <= day) total += e.amount;
    return total;
  }

  /** Sum of holds still in place on the account. */
  activeHolds(account: string): Minor {
    let total = 0;
    for (const h of this.#holds) if (h.account === account) total += h.amount;
    return total;
  }

  /** Available balance = ledger balance - active holds. */
  available(account: string, day: Day): Minor {
    return this.balance(account, day) - this.activeHolds(account);
  }

  /** Authorization states, derived from outcomes, holds and settlement entries. */
  authStates(): AuthState[] {
    const states: AuthState[] = [];
    for (const o of this.#outcomes) {
      if (o.eventType !== 'AUTHORIZATION' || !o.authId || (o.status !== 'APPROVED' && o.status !== 'DECLINED')) continue;
      const authId = o.authId;
      const authorized = o.amount ?? 0;
      if (o.status === 'DECLINED') {
        states.push(Object.freeze({ authId, account: o.account, status: 'DECLINED', authorized, activeHold: 0, detail: o.detail }));
        continue;
      }
      const activeHold = this.#holdRemaining(authId);
      const settlement = this.#entries.find((e) => e.kind === 'SETTLEMENT' && e.authId === authId);
      if (settlement) {
        const settled = -settlement.amount;
        const released = Math.max(authorized - settled, 0);
        states.push(Object.freeze({
          authId, account: o.account, status: 'SETTLED', authorized, settled, released, activeHold,
          detail: `settled ${this.fmt(o.account, settled)} of ${this.fmt(o.account, authorized)} held; ${this.fmt(o.account, released)} released`,
        }));
      } else {
        states.push(Object.freeze({
          authId, account: o.account, status: 'ACTIVE', authorized, activeHold,
          detail: `hold of ${this.fmt(o.account, activeHold)} active`,
        }));
      }
    }
    return states;
  }

  // ----------------------------------------------------------------- writes

  /**
   * Apply one event during the end-of-day cycle `cycle`.
   * Returns the outcome. A rejected event changes no balance, but its outcome is kept.
   */
  apply(ev: LedgerEvent, cycle: Day): Outcome {
    if (this.#seenEventIds.has(ev.id)) {
      return this.#outcome(ev, cycle, 'REJECTED', `duplicate event id ${ev.id}; ignored`, 'DUPLICATE_EVENT');
    }
    this.#seenEventIds.add(ev.id);

    const info = this.#accounts.get(ev.account);
    if (!info) return this.#outcome(ev, cycle, 'REJECTED', `unknown account ${ev.account}`, 'UNKNOWN_ACCOUNT');
    if (info.currency !== ev.currency) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.currency} event on a ${info.currency} account`, 'CURRENCY_MISMATCH');
    }
    if (ev.valueDay > Math.max(ev.bookingDay, cycle)) {
      return this.#outcome(ev, cycle, 'REJECTED', `value day ${ev.valueDay} is in the future`, 'FUTURE_VALUE_DATE');
    }
    if (ev.bookingDay < cycle) {
      this.#warn(ev.id, cycle, 'LATE_ARRIVAL',
        `booked on Day ${ev.bookingDay} but arrived after Day ${ev.bookingDay} closed; posted now with its own value day ${ev.valueDay}`);
    }
    if (ev.valueDay < ev.bookingDay) {
      this.#warn(ev.id, cycle, 'BACK_VALUED', `booked Day ${ev.bookingDay}, value day ${ev.valueDay}: closing balances from Day ${ev.valueDay} onward change`);
    }

    switch (ev.type) {
      case 'CREDIT': return this.#credit(ev, cycle);
      case 'DEBIT': return this.#debit(ev, cycle);
      case 'AUTHORIZATION': return this.#authorize(ev, cycle);
      case 'SETTLEMENT': return this.#settle(ev, cycle);
      case 'REVERSAL': return this.#reverse(ev, cycle);
    }
  }

  #credit(ev: CreditEvent, cycle: Day): Outcome {
    const total = parseAmount(ev.amount, ev.currency);
    const parts = ev.instalments && ev.instalments > 1 ? splitEvenly(total, ev.instalments) : [total];
    parts.forEach((amount, i) => {
      const entryId = parts.length > 1 ? `${ev.id}#${i + 1}` : ev.id;
      this.#post({ entryId, eventId: ev.id, account: ev.account, kind: 'CREDIT', amount, valueDay: ev.valueDay, cycle });
    });
    const how = parts.length > 1 ? ` as ${parts.length} instalments (${parts.map((p) => this.fmt(ev.account, p)).join(' + ')})` : '';
    return this.#outcome(ev, cycle, 'POSTED', `credit ${this.fmt(ev.account, total)}${how}, value Day ${ev.valueDay}`);
  }

  #debit(ev: DebitEvent, cycle: Day): Outcome {
    // A booked debit always posts. Only authorizations are checked against available balance.
    const amount = parseAmount(ev.amount, ev.currency);
    this.#post({ entryId: ev.id, eventId: ev.id, account: ev.account, kind: 'DEBIT', amount: -amount, valueDay: ev.valueDay, cycle });
    return this.#outcome(ev, cycle, 'POSTED', `debit ${this.fmt(ev.account, amount)}, value Day ${ev.valueDay}`);
  }

  #authorize(ev: AuthorizationEvent, cycle: Day): Outcome {
    if (this.#authOutcome(ev.authId)) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.authId} already exists`, 'DUPLICATE_AUTHORIZATION', ev.authId);
    }
    const amount = parseAmount(ev.amount, ev.currency);
    // Approve only if available balance stays >= 0 after the hold is applied.
    const availableAfter = this.available(ev.account, ev.bookingDay) - amount;
    if (availableAfter < 0) {
      return this.#outcome(ev, cycle, 'DECLINED',
        `${ev.authId} for ${this.fmt(ev.account, amount)} declined: available after hold would be ${this.fmt(ev.account, availableAfter)}`,
        'INSUFFICIENT_AVAILABLE_BALANCE', ev.authId, amount);
    }
    this.#hold({ eventId: ev.id, authId: ev.authId, account: ev.account, amount, cycle });
    return this.#outcome(ev, cycle, 'APPROVED',
      `${ev.authId} for ${this.fmt(ev.account, amount)} approved: available after hold ${this.fmt(ev.account, availableAfter)}`,
      undefined, ev.authId, amount);
  }

  #settle(ev: SettlementEvent, cycle: Day): Outcome {
    const auth = this.#authOutcome(ev.authId);
    if (!auth) {
      // No authorization event for this id: nothing is debited. The event and its rejection are kept.
      return this.#outcome(ev, cycle, 'REJECTED',
        `settlement of ${ev.amount} references ${ev.authId}, which has no authorization; no funds moved`,
        'UNKNOWN_AUTHORIZATION', ev.authId);
    }
    if (auth.account !== ev.account) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.authId} belongs to ${auth.account}`, 'ACCOUNT_MISMATCH', ev.authId);
    }
    if (auth.status === 'DECLINED') {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.authId} was declined; nothing to settle`, 'AUTHORIZATION_DECLINED', ev.authId);
    }
    if (this.#entries.some((e) => e.kind === 'SETTLEMENT' && e.authId === ev.authId)) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.authId} is already settled`, 'ALREADY_SETTLED', ev.authId);
    }
    const amount = parseAmount(ev.amount, ev.currency);
    const held = this.#holdRemaining(ev.authId);
    if (amount > held) {
      this.#warn(ev.id, cycle, 'OVER_SETTLEMENT', `${ev.authId} settles ${this.fmt(ev.account, amount)} against a hold of ${this.fmt(ev.account, held)}`);
    }
    this.#post({ entryId: ev.id, eventId: ev.id, account: ev.account, kind: 'SETTLEMENT', amount: -amount, valueDay: ev.valueDay, cycle, authId: ev.authId });
    // One settlement closes the authorization: the whole hold comes off, including any unused part.
    if (held > 0) this.#hold({ eventId: ev.id, authId: ev.authId, account: ev.account, amount: -held, cycle });
    const unused = Math.max(held - amount, 0);
    return this.#outcome(ev, cycle, 'POSTED',
      `${ev.authId} settled for ${this.fmt(ev.account, amount)} against a hold of ${this.fmt(ev.account, held)}; ${this.fmt(ev.account, unused)} released`,
      undefined, ev.authId);
  }

  #reverse(ev: ReversalEvent, cycle: Day): Outcome {
    const targets = this.#entries.filter((e) => e.eventId === ev.reverses && (e.kind === 'CREDIT' || e.kind === 'DEBIT'));
    if (targets.length === 0) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.reverses} has no posted credit or debit to reverse`, 'UNKNOWN_TARGET');
    }
    if (targets.some((t) => t.account !== ev.account)) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.reverses} is not on ${ev.account}`, 'ACCOUNT_MISMATCH');
    }
    const ids = new Set(targets.map((t) => t.entryId));
    if (this.#entries.some((e) => e.kind === 'REVERSAL' && e.reverses && ids.has(e.reverses))) {
      return this.#outcome(ev, cycle, 'REJECTED', `${ev.reverses} is already reversed`, 'ALREADY_REVERSED');
    }
    for (const t of targets) {
      this.#post({ entryId: `${ev.id}:${t.entryId}`, eventId: ev.id, account: ev.account, kind: 'REVERSAL', amount: -t.amount, valueDay: ev.valueDay, cycle, reverses: t.entryId });
    }
    const net = targets.reduce((s, t) => s - t.amount, 0);
    return this.#outcome(ev, cycle, 'POSTED', `reverses ${ev.reverses}: ${net >= 0 ? '+' : ''}${this.fmt(ev.account, net)}, value Day ${ev.valueDay}`);
  }

  // -------------------------------------------------------- end-of-day steps

  /** Overdraft fees already booked, as assessments. */
  feeAssessments(): FeeAssessment[] {
    return this.#entries
      .filter((e) => e.kind === 'OVERDRAFT_FEE')
      .map((e) => Object.freeze({ account: e.account, forDay: e.forDay!, cycle: e.cycle, closingBefore: e.basis!, fee: -e.amount, entryId: e.entryId }));
  }

  /**
   * End of day `cycle`: overdraft fees.
   * Looks back over every day of the window up to `cycle`, because a back-valued
   * entry (E7) can turn an earlier day negative after that day has closed.
   * Days are checked in order, so a fee booked for Day 2 counts in Day 3's balance.
   * At most one fee per account per day, ever: a day that already has a fee is skipped.
   * A fee is never refunded here, even if a later entry makes the day positive again.
   */
  assessOverdraftFees(cycle: Day): FeeAssessment[] {
    const assessed: FeeAssessment[] = [];
    for (const account of this.#accounts.keys()) {
      const ccy = this.currencyOf(account);
      for (let day = WINDOW_FIRST_DAY; day <= cycle; day++) {
        if (this.#entries.some((e) => e.kind === 'OVERDRAFT_FEE' && e.account === account && e.forDay === day)) continue;
        const closing = this.balance(account, day);
        if (closing >= 0) continue;
        const feeText = OVERDRAFT_FEE[ccy];
        if (!feeText) {
          const already = this.#warnings.some((w) => w.code === 'FEE_NOT_CONFIGURED' && w.eventId === `EOD:${account}:D${day}`);
          if (!already) this.#warn(`EOD:${account}:D${day}`, cycle, 'FEE_NOT_CONFIGURED', `${account} closed Day ${day} at ${this.fmt(account, closing)} but no ${ccy} overdraft fee is defined`);
          continue;
        }
        const fee = parseAmount(feeText, ccy);
        const entryId = `FEE:${account}:D${day}`;
        this.#post({ entryId, eventId: `EOD-D${cycle}`, account, kind: 'OVERDRAFT_FEE', amount: -fee, valueDay: day, cycle, forDay: day, basis: closing });
        assessed.push(Object.freeze({ account, forDay: day, cycle, closingBefore: closing, fee, entryId }));
      }
    }
    return assessed;
  }

  /**
   * End of the window: interest.
   * Each day's accrual = that day's closing balance (as the ledger stands now, with every
   * back-valued entry in place) x 0.04%, rounded to the currency's precision, positive days only.
   * The capitalized credit is the sum of those rounded accruals, so they always match exactly.
   */
  capitalizeInterest(lastDay: Day): InterestResult[] {
    if (this.#entries.some((e) => e.kind === 'INTEREST')) throw new Error('Interest has already been capitalized for this window');
    const results: InterestResult[] = [];
    for (const account of this.#accounts.keys()) {
      const accruals: InterestAccrual[] = [];
      for (let day = WINDOW_FIRST_DAY; day <= lastDay; day++) {
        const closing = this.balance(account, day);
        const accrual = closing > 0 ? divideRoundHalfUp(closing * DAILY_INTEREST.numerator, DAILY_INTEREST.denominator) : 0;
        accruals.push(Object.freeze({ day, closing, accrual }));
      }
      const total = accruals.reduce((s, a) => s + a.accrual, 0);
      let entryId: string | undefined;
      if (total > 0) {
        entryId = `INT:${account}`;
        this.#post({ entryId, eventId: `EOD-D${lastDay}`, account, kind: 'INTEREST', amount: total, valueDay: lastDay, cycle: lastDay });
      }
      results.push(Object.freeze({ account, accruals: Object.freeze(accruals), total, entryId }));
    }
    return results;
  }

  // ---------------------------------------------------------------- helpers

  #authOutcome(authId: string): Outcome | undefined {
    return this.#outcomes.find((o) => o.eventType === 'AUTHORIZATION' && o.authId === authId && (o.status === 'APPROVED' || o.status === 'DECLINED'));
  }

  #holdRemaining(authId: string): Minor {
    let total = 0;
    for (const h of this.#holds) if (h.authId === authId) total += h.amount;
    return total;
  }

  #post(e: Omit<Entry, 'seq'>): Entry {
    const entry: Entry = Object.freeze({ seq: ++this.#seq, ...e });
    this.#entries.push(entry);
    return entry;
  }

  #hold(h: Omit<HoldEntry, 'seq'>): void {
    this.#holds.push(Object.freeze({ seq: ++this.#seq, ...h }));
  }

  #outcome(ev: LedgerEvent, cycle: Day, status: OutcomeStatus, detail: string, code?: string, authId?: string, amount?: Minor): Outcome {
    const o: Outcome = Object.freeze({ seq: ++this.#seq, eventId: ev.id, eventType: ev.type, account: ev.account, cycle, status, code, authId, amount, detail });
    this.#outcomes.push(o);
    return o;
  }

  #warn(eventId: string, cycle: Day, code: string, detail: string): void {
    this.#warnings.push(Object.freeze({ seq: ++this.#seq, eventId, cycle, code, detail }));
  }
}
