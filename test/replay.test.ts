// The case-study stream, end to end. One test per acceptance criterion
// (accepted ones assert it; refused ones assert what actually happens instead),
// plus the numbers the replay prints.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../src/replay.ts';
import { EVENTS } from '../src/stream.ts';

const A = 'ACC-001';
const B = 'ACC-002';
const run = replay();
const { ledger } = run;
const day = (n: number) => run.days[n - 1];
const outcome = (id: string) => ledger.outcomes().find((o) => o.eventId === id)!;

// ---------------------------------------------------------------- criteria

test('criterion 1 (accepted): Day 2 closing at end of Day 5, before any fee, is AED -370.00', () => {
  let seen: number | undefined;
  replay(undefined, undefined, {
    beforeEndOfDay: (d, l) => { if (d === 5) seen = l.balance(A, 2); },
  });
  assert.equal(seen, -37000); // 1,200.00 - 950.00 - 620.00
});

test('criterion 2 (refused): E7 causes THREE overdraft fees, on Days 2, 4 and 5, not one', () => {
  const fees = ledger.feeAssessments().filter((f) => f.account === A);
  assert.deepEqual(fees.map((f) => f.forDay), [2, 4, 5]);
  assert.deepEqual(fees.map((f) => f.closingBefore), [-37000, -18000, -20500]);
  assert.ok(fees.every((f) => f.cycle === 5 && f.fee === 2500));
  // Day 3 is the trap: 250.00 - 620.00 + 400.00 = +30.00, and still +5.00 after the Day 2 fee.
  assert.equal(day(5).fees.length, 3);
});

test('criterion 2 (detail): without E7 and E9 there would be no fee at all', () => {
  const noE7 = replay(EVENTS.filter((e) => e.id !== 'E7' && e.id !== 'E9'));
  assert.equal(noE7.ledger.feeAssessments().length, 0);
});

test('criterion 3 (accepted): the Day 4 settlement of Auth-A is accepted; 15.00 of the hold is released', () => {
  assert.equal(outcome('E5').status, 'POSTED');
  const authA = day(4).auths.find((a) => a.authId === 'Auth-A')!;
  assert.equal(authA.status, 'SETTLED');
  assert.equal(authA.settled, 18500);
  assert.equal(authA.released, 1500);
});

test('criterion 4 (accepted): a settlement for an unknown authorization is rejected and no funds leave', () => {
  assert.equal(outcome('E6').status, 'REJECTED');
  assert.equal(outcome('E6').code, 'UNKNOWN_AUTHORIZATION');
  assert.equal(ledger.entries().filter((e) => e.eventId === 'E6').length, 0);
  assert.deepEqual(day(4).errors.map((e) => e.eventId), ['E6']);
  assert.equal(day(4).accounts.find((a) => a.account === A)!.closing, 46500); // 650.00 - 185.00 only
});

test('criterion 5 (premise false): Auth-B is DECLINED, so it never places a hold', () => {
  assert.equal(outcome('E8').status, 'DECLINED');
  assert.match(outcome('E8').detail, /-245\.00/); // -155.00 ledger - 90.00 hold
  assert.equal(ledger.holds().filter((h) => h.authId === 'Auth-B').length, 0);
  // The rule itself ("a hold reduces available, not ledger") is unit-tested in ledger.test.ts.
});

test('criterion 6 (refused): after E9, balances and fees do NOT return to their pre-E7 values', () => {
  const noE7 = replay(EVENTS.filter((e) => e.id !== 'E7' && e.id !== 'E9'));
  // With E7 and E9 replayed:
  assert.equal(ledger.balance(A, 6), 39093); // 390.00 + 0.93 interest
  assert.equal(ledger.feeAssessments().length, 3); // AED 75.00 of fees stay on the ledger
  assert.equal(outcome('E8').status, 'DECLINED'); // a decision made while E7 stood cannot be undone
  assert.ok(ledger.entries().some((e) => e.eventId === 'E7')); // and E7 itself is still there
  // As if E7 had never existed:
  assert.equal(noE7.ledger.balance(A, 6), 46603); // 465.00 + 1.03 interest
  assert.equal(noE7.ledger.outcomes().find((o) => o.eventId === 'E8')!.status, 'APPROVED');
  assert.equal(noE7.ledger.available(A, 6), 46603 - 9000); // Auth-B's hold is active there
});

test('criterion 7 (refused): the BHD instalments are 3.333 + 3.333 + 3.334, not 3 x 3.334', () => {
  const parts = ledger.entries().filter((e) => e.eventId === 'E10').map((e) => e.amount);
  assert.deepEqual(parts, [3333, 3333, 3334]);
  assert.equal(parts.reduce((s, p) => s + p, 0), 10000);
});

test('criterion 8 (refused): no interest remainder exists to discard; capitalized = sum of rounded accruals', () => {
  for (const r of run.interest) {
    const sum = r.accruals.reduce((s, a) => s + a.accrual, 0);
    assert.equal(r.total, sum);
    const posted = ledger.entries().filter((e) => e.kind === 'INTEREST' && e.account === r.account).reduce((s, e) => s + e.amount, 0);
    assert.equal(posted, sum);
  }
});

// ------------------------------------------------------------------ numbers

test('closing ledger balance printed at the end of each day', () => {
  const closings = run.days.map((d) => d.accounts.find((a) => a.account === A)!.closing);
  assert.deepEqual(closings, [25000, 25000, 65000, 46500, -23000, 39000]);
  assert.deepEqual(run.days.map((d) => d.accounts.find((a) => a.account === B)!.closing), [0, 0, 0, 0, 0, 10000]);
});

test('authorization states', () => {
  assert.equal(outcome('E3').status, 'APPROVED'); // 250.00 - 200.00 = 50.00 available
  assert.deepEqual(day(2).auths.map((a) => [a.authId, a.status]), [['Auth-A', 'ACTIVE']]);
  assert.deepEqual(day(6).auths.map((a) => [a.authId, a.status]), [['Auth-A', 'SETTLED'], ['Auth-B', 'DECLINED']]);
});

test('daily interest accruals and the capitalized totals', () => {
  const a = run.interest.find((r) => r.account === A)!;
  assert.deepEqual(a.accruals.map((x) => x.closing), [25000, 22500, 62500, 41500, 39000, 39000]);
  assert.deepEqual(a.accruals.map((x) => x.accrual), [10, 9, 25, 17, 16, 16]);
  assert.equal(a.total, 93);
  const b = run.interest.find((r) => r.account === B)!;
  assert.deepEqual(b.accruals.map((x) => x.accrual), [0, 0, 0, 0, 4, 4]);
  assert.equal(b.total, 8);
});

test('final balances: ACC-001 AED 390.93, ACC-002 BHD 10.008', () => {
  assert.equal(ledger.fmt(A, ledger.balance(A, 6)), '390.93');
  assert.equal(ledger.fmt(B, ledger.balance(B, 6)), '10.008');
});

test('E10 is booked on Day 5 but replayed after Day 5 closed: posted with a late-arrival warning', () => {
  assert.equal(outcome('E10').cycle, 6);
  assert.ok(day(6).warnings.some((w) => w.eventId === 'E10' && w.code === 'LATE_ARRIVAL'));
});

test('append-only: every entry ever written is still there, in write order', () => {
  const seqs = ledger.entries().map((e) => e.seq);
  assert.deepEqual(seqs, [...seqs].sort((x, y) => x - y));
  assert.equal(ledger.entries().length, 14); // E1 E2 E4 E5 E7 E9 + 3xE10 + 3 fees + 2 interest
});
