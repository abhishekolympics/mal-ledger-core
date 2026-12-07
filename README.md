# mal-ledger-core

An in-memory, append-only account ledger core. It replays the six-day event stream from the brief and prints, for each day, the closing ledger balance, fee assessments, authorization states and errors.

- No web layer, no database, no UI.
- No dependencies. Node runs the TypeScript files directly.

## Run it

You need **Node 22.18 or newer**. Node 22.18+ strips TypeScript types natively, so there is nothing to install and no build step.

```bash
node --version        # v22.18.0 or newer
npm run replay        # prints the day-by-day replay
npm test              # whole suite: 35 tests, 34 pass, 1 FAILS ON PURPOSE (see below)
npm run test:core     # everything except the deliberate failure: 34 tests, all pass
```

On Windows PowerShell, use `npm.cmd` (for example `npm.cmd run replay`) if script execution policy blocks `npm`.

## The one failing test

`test/known-gap.test.ts` fails on purpose. The brief asks for one failing test against my own design.

- **What it shows:** E7 caused AED 75.00 of overdraft fees, and those fees stay charged after E9 reverses E7. Interest, on the other hand, is recomputed from the corrected balances.
- **Why it's left failing:** the gap is the important finding, so it stays red and visible rather than being hidden.
- **The annotation** in the test explains what the failure reveals and what the fix would be. See also AMBIGUITIES.md, A6.

## Reading the output

Every day prints one block:

```
==================== END OF DAY 5 ====================
Events processed:            each event handled in this day's cycle: POSTED / APPROVED / DECLINED / REJECTED
Closing ledger balance:      opening + every entry with value day <= this day, after this day's fees,
                             as known at the end of this day; "available" = ledger - active holds
Fee assessments:             fees written at this end of day; "back-valued" means the fee is for an
                             earlier day that went negative after it had already closed
Authorization states:        ACTIVE (hold in place) / SETTLED (amount settled, amount released) / DECLINED
Errors:                      events that were rejected; they moved no money but are kept in the ledger
Warnings:                    events accepted but flagged: BACK_VALUED, LATE_ARRIVAL, OVER_SETTLEMENT
```

After Day 6 the end-of-window block prints:
- each day's closing balance as the ledger finally stands, with every back-valued entry in place;
- the daily interest accruals and their sum, which is the capitalized credit;
- the final balances.

**A closing balance can change after its day has closed.** E7 is value-dated Day 2 but booked on Day 5, so the end-of-Day-2 block (as known then) shows 250.00. The end-of-window line shows Day 2 as it finally stands. Both are correct for the moment they describe.

## Results

| | ACC-001 (AED) | ACC-002 (BHD) |
|---|---|---|
| Overdraft fees | 75.00: Days 2, 4 and 5, all charged at end of Day 5 | none |
| Interest capitalized, Day 6 | 0.93 = 0.10 + 0.09 + 0.25 + 0.17 + 0.16 + 0.16 | 0.008 = 0.004 + 0.004 |
| **Final ledger balance** | **390.93** | **10.008** |

- **Auth-A:** approved. It settled 185.00 and the other 15.00 was released.
- **Auth-B:** declined, because available after the hold would have been −245.00.
- **E6:** rejected as UNKNOWN_AUTHORIZATION.
- **E10:** posted as 3.333 + 3.333 + 3.334, with a LATE_ARRIVAL warning.
- **Ledger:** 14 entries, none changed or deleted.

Five of the eight acceptance criteria are wrong. They are refused, with the arithmetic, in **REJECTED.md**.

## Layout

```
src/money.ts      integer minor units, parsing/formatting, half-up rounding (BigInt), instalment split
src/events.ts     event and account types
src/stream.ts     the two accounts and events E1-E10, in the order the brief gives
src/rules.ts      every rule constant (fee, interest rate, window), explained in NUMBERS.md
src/ledger.ts     the ledger: append-only entries, holds, outcomes, warnings; fees; interest
src/replay.ts     drives the stream through end-of-day cycles and collects one report per day
src/print.ts      prints the replay
test/money.test.ts       rounding, splitting, precision
test/ledger.test.ts      ledger rules in isolation
test/replay.test.ts      the stream end to end: one test per acceptance criterion, plus every printed number
test/known-gap.test.ts   the deliberate failure
```

## Design in five lines

1. **Money is always an integer number of minor units:** fils, with AED to 2 decimals and BHD to 3. Interest rounding uses exact integer (BigInt) arithmetic, so no floating point touches an amount.
2. **Four lists are only ever appended to:** entries, holds, outcomes and warnings. Every list and every record is frozen.
3. **Balances and authorization states are never stored.** They are computed from those lists every time.
4. **A rejected or declined event still leaves a record** (an outcome). Nothing that arrives disappears.
5. **End of day looks back over every day already closed**, because a back-valued entry can turn an earlier day negative.

## Other documents

- **NUMBERS.md:** every constant, why that value and not half of it, and where every printed number comes from.
- **AMBIGUITIES.md:** every ambiguity found in the brief and how I resolved it.
- **REJECTED.md:** the refused criteria with reasons, and the approaches I dropped.
- **WORKLOG.md:** timestamped log of the work.
