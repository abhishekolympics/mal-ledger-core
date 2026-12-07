# NUMBERS

Every constant in the code, why it has that value, and what would happen at half of it. After that, a derivation of every number the replay prints.

## Part 1: constants

### Given by the brief (I did not choose these, but each one has a reason)

| Constant | Where | Value | Why this value, not half |
|---|---|---|---|
| Overdraft fee | `rules.ts` `OVERDRAFT_FEE.AED` | AED 25.00 | Set by the brief. Halving it to 12.50 still gives three fees (Day 3 would be +17.50), but ACC-001 would end at 428.48 instead of 390.93: fees of 37.50 instead of 75.00, and interest of 0.98 instead of 0.93, because the balances are higher. It is a pricing decision, so it lives in one place. |
| Daily interest | `rules.ts` `DAILY_INTEREST` | 4 / 10,000 (0.04%) | Set by the brief. Stored as an integer ratio, not `0.0004`, so the product `balance x 4` is an exact integer before the single rounding step. Half (2 / 10,000) would give ACC-001 0.47, not 0.93 / 2. Each day's halved amount is rounded on its own: 0.05 + 0.05 + 0.13 + 0.08 + 0.08 + 0.08. |
| Window | `rules.ts` `WINDOW_FIRST_DAY`, `WINDOW_LAST_DAY` | Day 1 to Day 6 | Set by the brief. Interest capitalizes at the end of Day 6. |
| AED decimals | `money.ts` `DECIMALS.AED` | 2 | ISO 4217: 1 dirham = 100 fils. |
| BHD decimals | `money.ts` `DECIMALS.BHD` | 3 | ISO 4217: 1 dinar = 1,000 fils. BHD is one of the few 3-decimal currencies, which is why the brief uses it. Half (1.5) is not a precision, and 2 decimals could not hold 3.333. |
| Approval threshold | `ledger.ts` `#authorize` | available after hold >= 0 | Set by the brief: "at or above zero". Exactly 0 is approved, and a test covers it. |
| Fees per account per day | `ledger.ts` `assessOverdraftFees` | at most 1 | Set by the brief: "once per day per account". This is why a day that already has a fee is skipped forever, and it is also why fees are never refunded (AMBIGUITIES.md A6). |
| Instalments in E10 | `stream.ts` | 3 | Set by the brief. |

### Chosen by me

| Constant | Where | Value | Why this value, and not half |
|---|---|---|---|
| Rounding threshold | `money.ts` `divideRoundHalfUp` | Round up when the remainder is >= **half** a minor unit (`2r >= d`), halves away from zero | Half a minor unit is the only symmetric threshold: values below it round down, values at or above it round up. At half that (a quarter unit), anything from 0.25 up would round up, a systematic overpayment of interest. No accrual in this stream lands exactly on .5 of a fil (the fractions are .0 and .6), so half-up and banker's rounding give the same 0.93 / 0.008 here. See A9. |
| Fee look-back depth | `ledger.ts` `assessOverdraftFees` | Every day from Day 1 up to today | A back-valued entry can turn any earlier day negative. E7, booked Day 5, reaches back 3 days. **At half the depth (3 days instead of 5 on the Day 5 cycle) the Day 2 fee would be missed**: the look-back would cover only Days 3 to 5. Total fees would be 50.00, not 75.00. In production the depth is a policy number (for example, the open statement period), not "forever". |
| Hold released on settlement | `ledger.ts` `#settle` | 100% of the remaining hold | One settlement closes the authorization, so the whole remaining hold comes off and the unused 15.00 of Auth-A goes back to available. Releasing only half would leave 7.50 frozen with no event that could ever release it. See A14. |
| Over-settlement tolerance | `ledger.ts` `#settle` | 0: any settlement above the hold warns | Card schemes allow some over-settlement (tips, fuel, hotels), but the size is scheme- and merchant-specific. With 0, every case gets a warning and a human looks. A 20% tolerance would hide real over-charges. The settlement still posts either way. See A15. |
| Instalment remainder placement | `money.ts` `splitEvenly` | Leftover fils go to the **last** instalments | 10.000 / 3 = 3.333 remainder 0.001. The last instalment absorbs it: 3.333, 3.333, 3.334. Parts differ by at most 1 fil and always sum exactly. The usual loan convention is that the final payment absorbs rounding. |
| Interest value day | `ledger.ts` `capitalizeInterest` | Day 6 | The brief says capitalize at the end of Day 6. So Day 6's own accrual is computed on Day 6's balance before the credit, and the credit cannot earn interest on itself inside the window: there is no compounding. |
| BHD overdraft fee | `rules.ts` | none (not configured) | The brief gives a fee only in AED. Guessing a BHD amount (25.00 AED is about 2.565 BHD, or a round 2.500) would be inventing a price. A negative BHD day raises a `FEE_NOT_CONFIGURED` warning instead. ACC-002 is never negative here, so it never fires. |
| Largest safe amount | `money.ts` `parseAmount` | `Number.MAX_SAFE_INTEGER` (about 9 x 10^15 minor units) | That is about 90 trillion AED, far beyond any account. Interest multiplies `balance x 4` in BigInt, so even that product cannot lose precision. |

## Part 2: where every printed number comes from

All amounts are AED for ACC-001 unless marked BHD. Negative = money out.

### Day by day, as known at each end of day

| Day | Events | Closing (as known then) | Available | Notes |
|---|---|---|---|---|
| 1 | E1 +1,200.00, E2 -950.00 | **250.00** | 250.00 | |
| 2 | E3 Auth-A hold 200.00 | **250.00** | **50.00** | A hold changes available, not ledger. 250.00 - 200.00 = 50.00 >= 0, so it is approved. |
| 3 | E4 +400.00 | **650.00** | 450.00 | 650.00 - 200.00 hold |
| 4 | E5 settles Auth-A 185.00; E6 rejected | **465.00** | 465.00 | 650.00 - 185.00. Hold of 200.00 released in full; 200.00 - 185.00 = **15.00** unused. E6 moves nothing. |
| 5 | E7 -620.00 value Day 2; E8 Auth-B 90.00 | **-230.00** | -230.00 | See the Day 5 calculation below. |
| 6 | E9 +620.00 value Day 2; E10 BHD 10.000 | **390.00**; BHD **10.000** | same | -230.00 + 620.00 = 390.00 |

### Day 5, step by step

Value-dated balances after E7, before any fee:

- Day 1 = 1,200.00 - 950.00 = 250.00
- Day 2 = 250.00 - 620.00 = **-370.00**. This is criterion 1, and it is correct.
- Day 3 = -370.00 + 400.00 = **+30.00**
- Day 4 = 30.00 - 185.00 = -155.00
- Day 5 = -155.00, with no new value-dated entries

**Auth-B (E8):** available = -155.00 ledger - 0 holds = -155.00. After a 90.00 hold it would be **-245.00**, which is below 0, so it is **declined**.

**End-of-Day-5 fees**, checking days in order (each fee counts in later days' balances):

| Day checked | Balance at that point | Fee? | Balance after |
|---|---|---|---|
| 1 | 250.00 | no | 250.00 |
| 2 | **-370.00** | 25.00 | -395.00 |
| 3 | 30.00 - 25.00 = **+5.00** | no: still positive | 5.00 |
| 4 | -155.00 - 25.00 = **-180.00** | 25.00 | -205.00 |
| 5 | -155.00 - 50.00 = **-205.00** | 25.00 | **-230.00** |

So there are three fees, 75.00 in total. Assessing every day on pre-fee balances (-370, +30, -155, -155) also gives three fees, on the same days, so the count does not depend on that ordering choice.

### End of window: balances as the ledger finally stands

After E9 (+620.00, value Day 2), each day's closing balance, with fees included and interest not yet:

| Day | Calculation | Closing | Interest at 0.04% | Rounded |
|---|---|---|---|---|
| 1 | 250.00 | 250.00 | 0.1000 | **0.10** |
| 2 | 250.00 - 25.00 fee | 225.00 | 0.0900 | **0.09** |
| 3 | 225.00 + 400.00 | 625.00 | 0.2500 | **0.25** |
| 4 | 625.00 - 185.00 - 25.00 fee | 415.00 | 0.1660 | **0.17** |
| 5 | 415.00 - 25.00 fee | 390.00 | 0.1560 | **0.16** |
| 6 | 390.00 | 390.00 | 0.1560 | **0.16** |
| | | | **sum** | **0.93** |

- **ACC-001 final:** 390.00 + 0.93 = **390.93**
- **ACC-002 (BHD):** 0.000 on Days 1 to 4, then 10.000 on Days 5 and 6 (E10 is value Day 5). 10.000 x 0.0004 = 0.004 on each of those two days, so 0.008. Final balance: **10.008**.
- **Capitalized total:** the sum of the rounded daily accruals, so it matches by construction. There is never a remainder to discard (criterion 8).

### Comparison numbers used in REJECTED.md

| Scenario | ACC-001 final | Fees | Interest | Auth-B |
|---|---|---|---|---|
| Actual replay (E7 then E9) | 390.93 | 75.00 | 0.93 | declined |
| As if E7 never existed (E7 and E9 both removed) | 466.03 | 0.00 | 1.03 = 0.10 + 0.10 + 0.26 + 0.19 + 0.19 + 0.19 | approved; its 90.00 hold is still active at the end, so available = 376.03 |
| Interest on balances *as known at each end of day* instead | (not used) | | 0.81 = 0.10 + 0.10 + 0.26 + 0.19 + 0.00 + 0.16 | |

- In the "as if E7 never existed" world, Day 4 is 465.00. 465.00 x 0.0004 = 0.186, which rounds to 0.19.

### Entry count: 14

| Source | Entries |
|---|---|
| E1, E2, E4, E5, E7, E9 | 6 |
| E10 as three instalments | 3 |
| Overdraft fees | 3 |
| Interest credits, one per account | 2 |

- **E3** is an authorization: it writes a hold, not an entry.
- **E6** is rejected.
- **E8** is declined.
- **Holds:** 2 records. Auth-A placed (+200.00), then released (-200.00).
