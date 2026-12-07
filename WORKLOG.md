# WORKLOG

Times are IST (UTC+5:30), 7 Dec 2026.

- **13:40** Finished the 25-minute knowledge quiz and opened the case study.
- **13:45** Read the brief end to end. Traced the replay for ACC-001 day by day before writing any code. Key findings so far:
  - E7 is booked on Day 5 but value-dated Day 2, so it changes the closing balances of Days 2 to 5 after the fact.
  - E10 is booked on Day 5 but sits after E9 (Day 6) in the stream, so it arrives late.
  - Three instalments of BHD 3.334 add up to 10.002, not 10.000.
- **13:58** Set up the repo. Plain Node 22 runs the TypeScript directly, with zero dependencies, so `npm install` is not needed.
- **14:00** Money module done:
  - Integer minor units with 2 decimals for AED and 3 for BHD.
  - Exact half-up rounding using BigInt.
  - A near-equal instalment split.
  - 6 tests pass.
- **16:05** Step 2 started: the ledger core. It keeps four append-only lists (entries, holds, outcomes, warnings). Balances and authorization states are always computed from them and never stored.
- **16:10** Ledger core done:
  - **Authorizations:** approved only if available balance stays at zero or above after the hold.
  - **Settlement:** one settlement closes an auth and releases the unused part of the hold.
  - **Unknown auth:** a settlement against an unknown auth is rejected, with the rejection recorded.
  - **Reversals:** post the opposite amount on the reversal's own value day.
  - **Instalments:** split near-equally.
  - **Rejected input:** duplicate ids, wrong currency and unknown accounts are rejected.
  - **Late events:** an event booked on a day that has already closed is posted with a LATE_ARRIVAL warning.
  - 19 tests pass.
  - **Stream check, no fees yet:** Auth-A approved (50.00 left), E6 rejected, Auth-B declined (available would be -245.00), E10 = 3.333 + 3.333 + 3.334.
- **16:13** End of day done:
  - **Fees:** at each end of day, look back over every day so far. Any day now closing negative and not yet charged gets a fee, value-dated to that day. At most one fee per account per day, and never refunded.
  - **Result:** the end of Day 5 charges three fees (Days 2, 4 and 5), not the one the brief expects. Day 3 stays positive at +30.00 (+5.00 after the Day 2 fee).
  - **Interest:** computed once, at the end of the window, from the final value-dated balances. Rounded per day; the capitalized amount is the sum of the rounded daily amounts, so no remainder is left over.
  - **Finals:** ACC-001 = 390.93; ACC-002 = 10.008.
  - **Printout:** `npm run replay` prints every day.
  - **Tests:** 34 pass.
  - **One test fails on purpose:** `test/known-gap.test.ts`. The fees that E7 caused stay charged after E9 reverses it, while interest is recomputed. This is left visible, not fixed.
- **16:26** Documents written: README, NUMBERS, AMBIGUITIES (24 items) and REJECTED.
  - **Checked by running them, not by hand:** the "what if it were half" figures in NUMBERS.md. A half fee gives 428.48, and a half interest rate gives 0.47, not 0.465. Two of my hand figures were wrong and are fixed.
  - **Interest rounding check:** the exact unrounded interest is 0.918, which rounds to 0.92. The sum of the rounded daily amounts is 0.93. Used in REJECTED.md, criterion 8.
