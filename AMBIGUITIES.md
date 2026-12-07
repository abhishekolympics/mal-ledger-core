# AMBIGUITIES

Every place where the brief can be read more than one way, the reading I chose, and whether the choice changes any printed number. Each entry gives the question, the options, my choice and the reason for it.

---

## Replay and time

### A1. Replay order vs booking day
- **Question:** the brief says "replayed in this order", but E10 (booked Day 5) comes after E9 (booked Day 6).
- **Options:** (a) sort by booking day, or (b) replay exactly as listed.
- **Chose (b):** that is what the brief says, and in production events do arrive out of order. Day 5 has already closed when E10 arrives, so E10 is posted in the Day 6 cycle with its own value day (5) and a `LATE_ARRIVAL` warning.
- **Effect on numbers:** none. ACC-002 is never negative, and interest is computed from value-dated balances at the end of the window, so sorting would give the same 10.008. It matters for the audit trail, not the money.
- **Code:** `replay.ts`, `ledger.ts` `apply`.

### A2. Which closing balance to print for a day
- **Question:** the closing balance is "all entries with value_date <= that day". A back-valued entry (E7) changes Day 2's closing balance on Day 5, after Day 2 has already been printed.
- **Chose:** each day's block prints the balance **as known at the end of that day**, which is what a customer or ops would have seen then. The end-of-window block reprints every day **as it finally stands**. Both are shown.
- **Code:** `replay.ts` `closeDay`, `print.ts`.

### A3. Does end of day re-examine days that have already closed?
- **Question:** a fee is assessed "when that day's closing ledger balance is negative". Day 2 closed at +250.00, then became -370.00 on Day 5.
- **Options:** (a) each end of day checks only its own day, giving 1 fee (Day 5), or (b) each end of day checks every day so far.
- **Chose (b):** the rule is defined on value-dated balances, and Day 2's value-dated balance *is* negative. Option (a) would make the fee depend on when an entry happened to arrive rather than on its value date.
- **Effect on numbers:** 3 fees (Days 2, 4, 5) instead of 1.
- **Code:** `ledger.ts` `assessOverdraftFees`.

### A4. "Booked with value_date equal to the day assessed": which day?
- **Question:** "the day assessed" could mean the day the assessment runs (Day 5) or the day being charged (Day 2).
- **Chose:** the day being charged. The fee for Day 2's overdraft is value Day 2.
- **Why:** the fee then sits in the same value-dated history as the overdraft it charges, and it counts in later days' balances in order (A5).
- **Effect on numbers:** with value Day 5 instead, Days 3 and 4 would not include the Day 2 fee, and interest would be slightly higher. The fee count stays at 3.

### A5. Does an earlier day's fee count toward a later day's balance?
- **Chose:** yes. Days are checked in ascending order, so the Day 2 fee is in Day 3's balance (+5.00) and in Day 4's (-180.00).
- **Why:** a fee is an entry like any other, and the brief's closing balance is "all entries".
- **Effect on numbers:** none on the count. Pre-fee balances (-370, +30, -155, -155) give the same three fee days. It does change the `basis` shown for the Day 4 and Day 5 fees (-180.00 and -205.00, rather than -155.00).
- **Risk:** in another stream a fee could tip a slightly positive day negative and cause a second fee, a fee cascade. Production would need a policy on whether a fee can trigger another fee. Here, Day 3 at +5.00 shows how close it came.

### A6. After E9 reverses E7, are the fees E7 caused refunded?
- **Question:** E9 says, with value Day 2, that E7 should never have counted. As the ledger finally stands, Days 2, 4 and 5 are all positive again. But the brief also says:
  - the fee is assessed **once** per day;
  - the ledger is append-only.
- **Options:**
  - (a) leave the fees;
  - (b) delete them (forbidden);
  - (c) write `FEE_REFUND` entries when a reversal makes a charged day non-negative.
- **Chose (a)** for this build, and recorded it as a **known gap** with a deliberately failing test (`test/known-gap.test.ts`).
- **Why not (c) yet:** whether a bank refunds fees caused by its own erroneous debit is a policy question. It is usually "yes", with an approval step. It is not a rule the brief gives. Building it silently would contradict "assessed once per day".
- **The inconsistency** this exposes: interest *is* recomputed from corrected balances (A8), but fees are not.
- **Effect on numbers:** the customer keeps 75.00 of fees, and criterion 6 is refused (REJECTED.md).

---

## Fees and interest

### A7. Overdraft fee for a BHD account
- **Question:** the fee is given only as "AED 25.00", yet it is "assessed once per day per account".
- **Options:**
  - (a) convert 25.00 AED to BHD;
  - (b) pick a round BHD price;
  - (c) define no BHD fee.
- **Chose (c):** a negative BHD day raises `FEE_NOT_CONFIGURED` instead of charging an invented amount.
- **Effect on numbers:** none. ACC-002 is never negative.

### A8. Interest on final balances or on balances as known each day?
- **Question:** back-valued entries change past days' balances. Interest could use each day's balance as known at that end of day, or the final value-dated balance.
- **Chose:** final value-dated balances, computed once at the end of Day 6.
- **Why:** value dating exists exactly so that interest follows the economically correct balance. Capitalization happens only at the end of Day 6, so there is no earlier booking to correct.
- **Effect on numbers:**
  - Chosen: interest **0.93**, final 390.93.
  - "As known" alternative: interest 0.81 = 0.10 + 0.10 + 0.26 + 0.19 + 0.00 + 0.16.

### A9. Rounding mode for daily accruals
- **Question:** the brief says "rounded to their own precision" but does not name a mode.
- **Chose:** half-up (halves away from zero), with exact integer arithmetic.
- **Effect on numbers:** none. No daily accrual in this stream falls exactly on half a fil: the fractions are .0 and .6. Half-even (banker's rounding) gives the same 0.93 and 0.008.
- **Risk:** in production the rounding mode is a product and regulatory decision and must be fixed and written down.

### A10. Compounding and the value day of the capitalized interest
- **Chose:**
  - accruals are simple, not compounded;
  - the single credit is value Day 6;
  - Day 6's own accrual uses Day 6's balance *before* the credit.
- **Why:** "capitalize as a single credit at end of Day 6".
- **Effect on numbers:** none inside the window, because the credit cannot earn interest on itself before the window ends.

### A11. Is the interest base after fees?
- **Chose:** yes. The base is the closing ledger balance, and fees are ledger entries.
- **Effect on numbers:** Day 2 earns on 225.00, not 250.00, and Days 4 and 5 on 415.00 and 390.00.

### A12. Do the rounded accruals sum to the capitalized total?
- **Chose:** the capitalized total is defined as the sum of the rounded daily accruals, so they match by construction and no remainder ever exists. This is why criterion 8 is refused.

---

## Authorizations and settlements

### A13. Which balance an authorization is checked against
- **Chose:** the ledger balance as of the authorization's booking day (value-dated entries up to that day), minus active holds.
- **Effect on numbers:** none here, because booking and value day are the same for E3 and E8.
- **Note:** E7 (same cycle, earlier in the stream) already counts when E8 is checked. That is why Auth-B sees -155.00 and is declined.

### A14. Partial settlement: release the rest, or keep the hold open?
- **Question:** Auth-A held 200.00 and settled 185.00.
- **Options:** (a) one settlement closes the authorization and releases the unused 15.00, or (b) keep 15.00 held for a later settlement.
- **Chose (a):** the brief has no second settlement for Auth-A, and criterion 3 expects acceptance.
- **Risk:** real card schemes allow multiple partial clearings (split shipments). Production needs an explicit "final settlement" flag or an expiry. See the architecture document.

### A15. Settlement larger than the hold
- **Chose:** post it with an `OVER_SETTLEMENT` warning. The merchant has already been paid by the network, so refusing to book it would put the ledger out of step with reality.
- **Effect on numbers:** none. Nothing over-settles in this stream.

### A16. Settlement for an unknown authorization (E6)
- **Chose:** reject it, move no money, and keep the event and its rejection on record (`UNKNOWN_AUTHORIZATION`). This follows the brief, and criterion 4 is accepted.
- **Caveat:** in production, card schemes can force-post a settlement without an authorization (offline transactions, timeouts), and the bank is still liable to pay. A pure reject is right for the ledger's balance. Operationally, the item must go to an exceptions queue, not disappear. See the architecture document.

### A17. Settlement against a declined authorization, or a second settlement
- **Chose:** reject them (`AUTHORIZATION_DECLINED`, `ALREADY_SETTLED`). These are not in the stream, but they are covered by tests.

### A18. Auth-B is never settled. Does its hold expire?
- **Question:** the brief has no expiry rule.
- **Chose:** no expiry inside the window. Here it doesn't matter, because Auth-B was declined and never placed a hold.
- **Effect on numbers:** in the "as if E7 never existed" comparison, Auth-B would be approved and its 90.00 would stay held at the end of Day 6 (available 376.03).

### A19. Is a decision made on a balance that is later corrected reopened?
- **Question:** Auth-B was declined on Day 5 because of E7, and E7 was reversed on Day 6.
- **Chose:** no. A decline is a real-time answer already given to the merchant. Replaying it would not un-decline a card at a till.
- **Effect on numbers:** this is why "after E9, everything returns to pre-E7" (criterion 6) is impossible.

---

## Amounts and events

### A20. "Three equal instalments" of BHD 10.000
- **Question:** 10.000 / 3 = 3.3333..., which cannot be represented with 3 decimals.
- **Options:**
  - (a) 3 x 3.334 = 10.002, which creates money and is criterion 7;
  - (b) 3 x 3.333 = 9.999, which loses money;
  - (c) parts that differ by at most 0.001 and sum exactly.
- **Chose (c):** 3.333 + 3.333 + 3.334. The last instalment absorbs the leftover fil. All three are value Day 5.
- **Code:** `money.ts` `splitEvenly`.

### A21. What a reversal may target, and its value date
- **Chose:**
  - a reversal posts the exact opposite of the target's entries, with the **reversal's own** value day (Day 2 for E9, which happens to equal E7's);
  - it can target a credit or a debit, and only once;
  - an unknown or already-reversed target is rejected.
- **Not handled:** reversing a settlement, fee or interest entry. Out of scope.

### A22. Inputs the brief does not mention
Each of these is rejected with an outcome and a test:
- **Duplicate event id:** idempotency.
- **Wrong currency for the account.**
- **Unknown account.**
- **Value day in the future:** a value date may be in the past (back-valued), but not after its booking day.

### A23. Is a debit checked against available balance?
- **Chose:** no. Only authorizations are checked. A booked debit or settlement is something that has already happened (E7 takes the account to -370.00), which is why overdraft fees exist at all.

### A24. "Interest" in a UAE bank
- **Question:** Mal is positioned as an Islamic digital bank. Under Sharia rules a customer cannot be paid interest (riba), and late-payment fee income is usually given to charity rather than kept.
- **Chose:** implement the brief's arithmetic literally, as daily accrual and a single capitalized credit. In an Islamic product the same mechanics would be a profit distribution (for example, on a Mudarabah or Wakalah account), and fee income would go to a charity account.
- **Effect on numbers:** none here. It is noted in the architecture document.
