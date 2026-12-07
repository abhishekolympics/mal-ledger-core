import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/ledger.ts';
import type { AccountSpec, LedgerEvent } from '../src/events.ts';

const AED: AccountSpec[] = [{ id: 'A', currency: 'AED', opening: '0.00' }];
const ev = (e: Partial<LedgerEvent> & Pick<LedgerEvent, 'id' | 'type'>): LedgerEvent =>
  ({ bookingDay: 1, valueDay: 1, account: 'A', currency: 'AED', ...e }) as LedgerEvent;

test('closing balance counts only entries with value day <= that day', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  l.apply(ev({ id: 'd1', type: 'DEBIT', amount: '30.00', bookingDay: 3, valueDay: 3 }), 3);
  assert.equal(l.balance('A', 1), 10000);
  assert.equal(l.balance('A', 2), 10000);
  assert.equal(l.balance('A', 3), 7000);
});

test('a back-valued debit changes the closing balance of earlier days', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  assert.equal(l.balance('A', 2), 10000);
  l.apply(ev({ id: 'd1', type: 'DEBIT', amount: '150.00', bookingDay: 5, valueDay: 2 }), 5);
  assert.equal(l.balance('A', 1), 10000);
  assert.equal(l.balance('A', 2), -5000);
  assert.ok(l.warnings().some((w) => w.code === 'BACK_VALUED'));
});

test('authorization is approved only if available balance stays >= 0 after the hold', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  assert.equal(l.apply(ev({ id: 'a1', type: 'AUTHORIZATION', authId: 'X', amount: '100.00' }), 1).status, 'APPROVED'); // exactly 0 left
  assert.equal(l.apply(ev({ id: 'a2', type: 'AUTHORIZATION', authId: 'Y', amount: '0.01' }), 1).status, 'DECLINED');
});

test('an approved hold reduces available balance but not ledger balance', () => {
  // This is the Auth-B criterion tested on a stream where its premise is true.
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '465.00' }), 1);
  l.apply(ev({ id: 'a1', type: 'AUTHORIZATION', authId: 'B', amount: '90.00' }), 1);
  assert.equal(l.balance('A', 1), 46500);
  assert.equal(l.available('A', 1), 37500);
});

test('a declined authorization places no hold', () => {
  const l = new Ledger(AED);
  const o = l.apply(ev({ id: 'a1', type: 'AUTHORIZATION', authId: 'B', amount: '90.00' }), 1);
  assert.equal(o.status, 'DECLINED');
  assert.equal(o.code, 'INSUFFICIENT_AVAILABLE_BALANCE');
  assert.equal(l.activeHolds('A'), 0);
  assert.equal(l.authStates()[0].status, 'DECLINED');
  assert.equal(l.authStates()[0].authorized, 9000);
});

test('a settlement below the hold posts the settled amount and releases the rest', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '250.00' }), 1);
  l.apply(ev({ id: 'a1', type: 'AUTHORIZATION', authId: 'A', amount: '200.00', bookingDay: 2, valueDay: 2 }), 2);
  assert.equal(l.available('A', 2), 5000);
  const o = l.apply(ev({ id: 's1', type: 'SETTLEMENT', authId: 'A', amount: '185.00', bookingDay: 4, valueDay: 4 }), 4);
  assert.equal(o.status, 'POSTED');
  assert.equal(l.balance('A', 4), 6500); // 250 - 185
  assert.equal(l.activeHolds('A'), 0); // the unused 15 is released too
  const s = l.authStates()[0];
  assert.equal(s.status, 'SETTLED');
  assert.equal(s.settled, 18500);
  assert.equal(s.released, 1500);
});

test('a settlement for an unknown authorization is rejected and moves no money', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  const o = l.apply(ev({ id: 's1', type: 'SETTLEMENT', authId: 'Z', amount: '80.00' }), 1);
  assert.equal(o.status, 'REJECTED');
  assert.equal(o.code, 'UNKNOWN_AUTHORIZATION');
  assert.equal(l.balance('A', 1), 10000);
  assert.equal(l.entries().filter((e) => e.eventId === 's1').length, 0);
  assert.equal(l.outcomes().filter((x) => x.eventId === 's1').length, 1); // the rejection itself is recorded
});

test('settling a declined or already settled authorization is rejected', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'a0', type: 'AUTHORIZATION', authId: 'D', amount: '10.00' }), 1);
  assert.equal(l.apply(ev({ id: 's0', type: 'SETTLEMENT', authId: 'D', amount: '10.00' }), 1).code, 'AUTHORIZATION_DECLINED');
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  l.apply(ev({ id: 'a1', type: 'AUTHORIZATION', authId: 'S', amount: '10.00' }), 1);
  l.apply(ev({ id: 's1', type: 'SETTLEMENT', authId: 'S', amount: '10.00' }), 1);
  assert.equal(l.apply(ev({ id: 's2', type: 'SETTLEMENT', authId: 'S', amount: '10.00' }), 1).code, 'ALREADY_SETTLED');
});

test('a reversal posts the opposite amount with its own value day and cannot repeat', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '250.00' }), 1);
  l.apply(ev({ id: 'd7', type: 'DEBIT', amount: '620.00', bookingDay: 5, valueDay: 2 }), 5);
  assert.equal(l.balance('A', 2), -37000);
  assert.equal(l.apply(ev({ id: 'r9', type: 'REVERSAL', reverses: 'd7', bookingDay: 6, valueDay: 2 }), 6).status, 'POSTED');
  assert.equal(l.balance('A', 2), 25000);
  assert.equal(l.entries().length, 3); // nothing removed: credit, debit, reversal
  assert.equal(l.apply(ev({ id: 'r10', type: 'REVERSAL', reverses: 'd7', bookingDay: 6, valueDay: 2 }), 6).code, 'ALREADY_REVERSED');
  assert.equal(l.apply(ev({ id: 'r11', type: 'REVERSAL', reverses: 'nope', bookingDay: 6, valueDay: 2 }), 6).code, 'UNKNOWN_TARGET');
});

test('a credit in instalments posts near-equal parts that sum exactly', () => {
  const l = new Ledger([{ id: 'B', currency: 'BHD', opening: '0.000' }]);
  l.apply({ id: 'E10', type: 'CREDIT', account: 'B', currency: 'BHD', amount: '10.000', instalments: 3, bookingDay: 5, valueDay: 5 }, 5);
  assert.deepEqual(l.entries().map((e) => e.amount), [3333, 3333, 3334]);
  assert.equal(l.balance('B', 5), 10000);
});

test('the ledger is append-only: stored items cannot be changed', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  const list = l.entries();
  assert.throws(() => { (list as any).push({}); }, TypeError);
  assert.throws(() => { (list[0] as any).amount = 1; }, TypeError);
  assert.throws(() => { (l.outcomes()[0] as any).status = 'REJECTED'; }, TypeError);
  assert.equal(l.balance('A', 1), 10000);
});

test('duplicate event ids, wrong currency and unknown accounts are rejected', () => {
  const l = new Ledger(AED);
  l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1);
  assert.equal(l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '100.00' }), 1).code, 'DUPLICATE_EVENT');
  assert.equal(l.apply(ev({ id: 'c2', type: 'CREDIT', amount: '1.000', currency: 'BHD' }), 1).code, 'CURRENCY_MISMATCH');
  assert.equal(l.apply(ev({ id: 'c3', type: 'CREDIT', amount: '1.00', account: 'NOPE' }), 1).code, 'UNKNOWN_ACCOUNT');
  assert.equal(l.balance('A', 1), 10000);
});

test('an event booked on an earlier day than the current cycle is posted with a late-arrival warning', () => {
  const l = new Ledger(AED);
  const o = l.apply(ev({ id: 'c1', type: 'CREDIT', amount: '10.00', bookingDay: 5, valueDay: 5 }), 6);
  assert.equal(o.status, 'POSTED');
  assert.equal(l.balance('A', 5), 1000);
  assert.ok(l.warnings().some((w) => w.code === 'LATE_ARRIVAL' && w.eventId === 'c1'));
});
