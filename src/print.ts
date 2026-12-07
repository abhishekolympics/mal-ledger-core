// Prints the replay: one block per day, then the end-of-window summary.
// Run: npm run replay   (PowerShell: npm.cmd run replay)

import { replay } from './replay.ts';
import { WINDOW_FIRST_DAY, WINDOW_LAST_DAY } from './rules.ts';

const { ledger, days, interest } = replay();
const out: string[] = [];
const line = (s = '') => out.push(s);
const pad = (s: string, n: number) => s.padStart(n);

for (const d of days) {
  line(`==================== END OF DAY ${d.day} ====================`);
  line('Events processed:');
  if (d.events.length === 0) line('  (none)');
  for (const o of d.events) line(`  ${o.eventId.padEnd(4)} ${o.status.padEnd(8)} ${o.detail}`);

  line('Closing ledger balance (all entries with value day <= this day, after fees):');
  for (const a of d.accounts) {
    const ccy = ledger.currencyOf(a.account);
    line(`  ${a.account} ${ccy} ${pad(ledger.fmt(a.account, a.closing), 10)}   available ${pad(ledger.fmt(a.account, a.available), 10)}`);
  }

  line('Fee assessments:');
  if (d.fees.length === 0) line('  none');
  for (const f of d.fees) {
    const back = f.forDay < d.day ? `  (back-valued: Day ${f.forDay} turned negative after it closed)` : '';
    line(`  ${f.account} overdraft fee ${ledger.fmt(f.account, f.fee)} for Day ${f.forDay}, value Day ${f.forDay}; Day ${f.forDay} closing before fee ${ledger.fmt(f.account, f.closingBefore)}${back}`);
  }

  line('Authorization states:');
  if (d.auths.length === 0) line('  none');
  for (const a of d.auths) line(`  ${a.authId.padEnd(7)} ${a.status.padEnd(8)} ${a.detail}`);

  line('Errors:');
  if (d.errors.length === 0) line('  none');
  for (const e of d.errors) line(`  ${e.eventId} ${e.code}: ${e.detail}`);

  if (d.warnings.length > 0) {
    line('Warnings:');
    for (const w of d.warnings) line(`  ${w.eventId} ${w.code}: ${w.detail}`);
  }
  line();
}

line(`==================== END OF WINDOW (after Day ${WINDOW_LAST_DAY}) ====================`);
line('Closing balance by value day, as the ledger finally stands (fees included, interest not yet):');
for (const r of interest) {
  const cells = r.accruals.map((a) => `D${a.day} ${ledger.fmt(r.account, a.closing)}`);
  line(`  ${r.account}: ${cells.join(' | ')}`);
}
line();
line(`Interest: 0.04% per day on each positive closing balance, rounded per day, capitalized at end of Day ${WINDOW_LAST_DAY}:`);
for (const r of interest) {
  const cells = r.accruals.map((a) => ledger.fmt(r.account, a.accrual));
  line(`  ${r.account}: ${cells.join(' + ')} = ${ledger.fmt(r.account, r.total)}  (sum of rounded daily accruals = capitalized credit)`);
}
line();
line('Final ledger balances:');
for (const account of ledger.accountIds()) {
  const fees = ledger.feeAssessments().filter((f) => f.account === account).reduce((s, f) => s + f.fee, 0);
  const int = interest.find((r) => r.account === account)?.total ?? 0;
  line(`  ${account} ${ledger.currencyOf(account)} ${ledger.fmt(account, ledger.balance(account, WINDOW_LAST_DAY))}   (fees ${ledger.fmt(account, fees)}, interest ${ledger.fmt(account, int)})`);
}
line();
line(`Window: Day ${WINDOW_FIRST_DAY} to Day ${WINDOW_LAST_DAY}. Ledger entries: ${ledger.entries().length}, none changed or deleted.`);

console.log(out.join('\n'));
