// ONE FAILING TEST, ON PURPOSE.
//
// It states what a customer would reasonably expect, and my design does not do it.
// It is kept red so the gap stays visible. `npm test` therefore shows 1 failure;
// `npm run test:core` runs everything else.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../src/replay.ts';

test('KNOWN GAP: fees caused only by a debit that was later reversed should be refunded', () => {
  const { ledger } = replay();

  // E7 (AED 620.00, value Day 2) pushed Days 2, 4 and 5 below zero, so the end of Day 5
  // charged three overdraft fees. On Day 6, E9 reversed E7 with the same value day,
  // Day 2. Back-dating the reversal like that says "E7 should never have counted".
  // As the ledger finally stands, none of those days is negative any more
  // (Day 2 = +225.00, Day 4 = +415.00, Day 5 = +390.00).
  const negativeDaysNow = [2, 4, 5].filter((d) => ledger.balance('ACC-001', d) < 0);
  assert.deepEqual(negativeDaysNow, []); // this part passes

  // A customer would expect the AED 75.00 back.
  const netFees = ledger.entries()
    .filter((e) => e.account === 'ACC-001' && e.kind === 'OVERDRAFT_FEE')
    .reduce((s, e) => s + e.amount, 0);

  // FAILS: netFees is -7500 (AED -75.00).
  //
  // What it reveals:
  // 1. My fee step only ever ADDS fees. "Once per day per account" makes each day's fee
  //    final, and append-only means I can't delete it. Nothing ever writes the matching
  //    refund entry (+25.00, same value day).
  // 2. Interest IS recomputed from the final value-dated balances (Day 2 earns on +225.00),
  //    but fees are not. The same back-valued correction is applied to one rule and
  //    not the other. That inconsistency is the real finding.
  // 3. The fix is not to delete fees. It is a FEE_REFUND entry, written at end of day
  //    when a back-valued REVERSAL leaves a fee's day non-negative. In a bank that
  //    probably needs a policy decision and a maker-checker approval, which is why I
  //    didn't build it inside the replay window. See AMBIGUITIES.md (A6).
  assert.equal(netFees, 0, `customer still pays ${ledger.fmt('ACC-001', -netFees)} in fees for a debit the bank reversed`);
});
