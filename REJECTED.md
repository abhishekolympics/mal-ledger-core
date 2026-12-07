# REJECTED

Part 1 covers the acceptance criteria. Part 2 covers the approaches I dropped.

## Part 1: acceptance criteria

| # | Criterion | Verdict |
|---|---|---|
| 1 | Day 2 closing, at end of Day 5 before fees, is AED -370.00 | **Accepted** |
| 2 | E7 causes exactly one overdraft fee, on Day 2 | **Refused** |
| 3 | The Day 4 settlement of Auth-A must be accepted | **Accepted** |
| 4 | A settlement for an unknown authorization is rejected; no funds leave | **Accepted**, with a production caveat |
| 5 | If Auth-B is approved, its hold reduces available but not ledger | **Rule accepted, premise refused** |
| 6 | After E9, all balances and fees return to their pre-E7 values | **Refused** |
| 7 | The three BHD instalments in E10 must each be 3.334 | **Refused** |
| 8 | If rounded accruals don't sum to the capitalized total, the remainder is discarded | **Refused** |

Each verdict has a test in `test/replay.test.ts`. The tests for accepted criteria assert the criterion. The tests for refused criteria assert what actually happens instead.

### 1. Accepted
1,200.00 - 950.00 - 620.00 = **-370.00**. Measured by a hook that runs at the end of Day 5 before fees are assessed.

### 2. Refused: E7 causes three fees, not one
- **After E7, before fees:** the value-dated closing balances are:

  | Day 1 | Day 2 | Day 3 | Day 4 | Day 5 |
  |---|---|---|---|---|
  | 250.00 | **-370.00** | **+30.00** | **-155.00** | **-155.00** |

- **Fees charged:** three days are negative, so the end of Day 5 charges three fees of 25.00 (Days 2, 4 and 5), 75.00 in total.
- **Day 3 is not charged:** it is +30.00, and still +5.00 after the Day 2 fee is counted.
- **Without E7:** no day is ever negative. So all three fees are caused by E7.
- **"Exactly one" would hold only if** end of day ignored days that had already closed. Then the fee would land on Day 5 rather than Day 2, which contradicts the criterion's own "on Day 2". See AMBIGUITIES.md A3 and A4.

### 3. Accepted
- **The balance check:** Auth-A held 200.00 on Day 2, when available was 250.00, leaving 50.00.
- **The settlement:** 185.00 on Day 4, which is no more than the hold.
- **The release:** the unused 15.00 is released, because one settlement closes the authorization (AMBIGUITIES.md A14).

### 4. Accepted, with a production caveat
- **What happens:** E6 references Auth-Z, which has no authorization. It is rejected with `UNKNOWN_AUTHORIZATION` and writes no entry, so ACC-001 stays at 465.00 on Day 4. The event and its rejection stay on record.
- **The caveat:** in a real card scheme an unmatched settlement can be a legitimate force-post that the bank must still pay. The ledger should not debit the customer blindly. It also should not just drop the item: it belongs in an exceptions queue (AMBIGUITIES.md A16).

### 5. Rule accepted, premise refused: Auth-B is declined
- **The calculation:** on Day 5, after E7, ledger = -155.00, active holds = 0, so available = -155.00. A 90.00 hold would leave **-245.00**, which is below zero.
- **The result:** Auth-B is declined and never places a hold.
- **The rule itself** (a hold reduces available but not ledger) is correct. It is tested separately on Auth-A: Day 2 ledger 250.00, available 50.00.

### 6. Refused: E9 does not restore the pre-E7 state
E9 reverses E7's 620.00 with value Day 2, so the *620.00* is undone. Three other things are not:

1. **Fees:** E7 caused 75.00 of fees, and the brief says a fee is assessed **once** per day, on an append-only ledger. They stay. This is the deliberately failing test (AMBIGUITIES.md A6).
2. **Auth-B:** it was declined because of E7. A decline already given cannot be replayed into an approval (AMBIGUITIES.md A19).
3. **Interest:** it is computed on the final balances, which include the fees, so it differs too.

| | Actual (E7 then E9) | As if E7 never happened |
|---|---|---|
| Fees | 75.00 | 0.00 |
| Interest | 0.93 | 1.03 |
| ACC-001 final | **390.93** | **466.03** |
| Auth-B | declined | approved, 90.00 held |

The only thing that does return to its pre-E7 value is the sum of E7 and E9: zero.

### 7. Refused: 3 x 3.334 = 10.002, not 10.000
- **The problem:** three instalments of 3.334 would create 0.002 BHD from nothing.
- **Why "equal" can't work:** 10.000 / 3 cannot be represented with 3 decimals, so the instalments cannot be exactly equal.
- **What I do instead:** split into **3.333 + 3.333 + 3.334**, which sums to exactly 10.000, with the parts differing by at most 1 fil (AMBIGUITIES.md A20).

### 8. Refused: there is no remainder, and discarding one would be wrong
- **Why no remainder exists:** the capitalized total is the **sum of the rounded daily accruals**, so it matches them by construction. This is the brief's own rule: "The rounded daily accruals must sum exactly to the capitalized total."
- **Results:**
  - ACC-001: 0.10 + 0.09 + 0.25 + 0.17 + 0.16 + 0.16 = **0.93**
  - ACC-002: 0.004 + 0.004 = **0.008**
- **Why discarding would be wrong:**
  - The exact, unrounded accruals sum to 0.918 here. Rounding that once gives 0.92, which is 0.01 less than the rounded daily accruals add up to (0.93).
  - So a design that rounds the total separately from the days *does* produce a difference. "Discarding" it would mean money that was accrued is never paid, or never accounted for. In a bank, a rounding difference goes to an explicit rounding account. It is not thrown away.

---

## Part 2: approaches dropped

### Changed during the build

1. **Reading the authorization amount back out of the outcome text.**
   - **What I tried first:** a declined authorization places no hold, so its amount was not stored anywhere. My first version of `authStates()` recovered the amount by parsing the outcome's `detail` string with a regular expression.
   - **Why I dropped it:** it worked, but it tied the money to display text.
   - **What replaced it:** an explicit `amount` field on the outcome record.
2. **A convoluted "released" formula.**
   - **What I tried first:** the first version computed the released amount with a conditional that mixed in the active hold: `authorized - activeHold - min(settled, authorized) >= 0 ? ... : 0`.
   - **What replaced it:** plain `authorized - settled`, floored at 0. It gives the same answer for every case in the stream, and I can explain it in one sentence.
   - **Why the active hold isn't needed:** a settlement always releases the whole remaining hold, so the active hold is 0 once an authorization is settled.

### Considered before writing code, and not built

| Approach | Why not |
|---|---|
| Store a running balance per account and update it | It is a mutable field, and back-valued entries (E7, E9) would require rewriting past days. Computing the balance from entries is O(entries) per read, which is fine for 14 entries. The cost at 100x scale is discussed in the architecture document. |
| Floating-point amounts with `toFixed` | 0.1 + 0.2 problems, and BHD's 3 decimals make it worse. All amounts are integers in minor units, and the one multiplication (interest) uses BigInt. |
| Sort the stream by booking day before replaying | The brief says "in this order", and a ledger must cope with late arrivals. E10 gives the same money either way (AMBIGUITIES.md A1). |
| Delete fees, or recompute them from scratch, after a reversal | Deleting breaks append-only. Recomputing from scratch would silently refund fees, which is a policy decision the brief doesn't make. Kept as a known gap with a failing test instead (AMBIGUITIES.md A6). |
| A charged-days set to prevent double fees | Unnecessary state. Whether a fee exists for (account, day) is answered from the entries themselves. |
| Throwing an exception for a rejected event | That would lose the event. A rejected event is data too, so it is recorded as an outcome and the replay continues. |
