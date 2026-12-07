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
