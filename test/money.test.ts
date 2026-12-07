import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, formatAmount, divideRoundHalfUp, splitEvenly } from '../src/money.ts';

test('parses amounts into integer minor units per currency', () => {
  assert.equal(parseAmount('1,200.00', 'AED'), 120000);
  assert.equal(parseAmount('950.00', 'AED'), 95000);
  assert.equal(parseAmount('10.000', 'BHD'), 10000);
  assert.equal(parseAmount('0.000', 'BHD'), 0);
  assert.equal(parseAmount('-370.00', 'AED'), -37000);
});

test('refuses more decimals than the currency allows', () => {
  assert.throws(() => parseAmount('3.334', 'AED'));
  assert.throws(() => parseAmount('1.0001', 'BHD'));
});

test('formats minor units back to the currency precision', () => {
  assert.equal(formatAmount(120000, 'AED'), '1,200.00');
  assert.equal(formatAmount(-37000, 'AED'), '-370.00');
  assert.equal(formatAmount(3334, 'BHD'), '3.334');
  assert.equal(formatAmount(8, 'BHD'), '0.008');
});

test('rounds half away from zero with integer arithmetic only', () => {
  assert.equal(divideRoundHalfUp(41500 * 4, 10000), 17); // 16.6 fils -> 17
  assert.equal(divideRoundHalfUp(39000 * 4, 10000), 16); // 15.6 fils -> 16
  assert.equal(divideRoundHalfUp(25000 * 4, 10000), 10); // exactly 10
  assert.equal(divideRoundHalfUp(5, 10), 1); // a true half goes up
  assert.equal(divideRoundHalfUp(-5, 10), -1); // and away from zero when negative
  assert.equal(divideRoundHalfUp(4, 10), 0);
});

test('splits BHD 10.000 into three near-equal instalments that sum exactly', () => {
  const parts = splitEvenly(10000, 3);
  assert.deepEqual(parts, [3333, 3333, 3334]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 10000);
});

test('three instalments of 3.334 would create money (the refused criterion)', () => {
  assert.equal(3 * parseAmount('3.334', 'BHD'), 10002); // 0.002 BHD more than was credited
});
