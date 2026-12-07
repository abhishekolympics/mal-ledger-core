// The case-study input, exactly as given, in the order it must be replayed.
import type { AccountSpec, LedgerEvent } from './events.ts';

export const ACCOUNTS: readonly AccountSpec[] = Object.freeze([
  { id: 'ACC-001', currency: 'AED', opening: '0.00' },
  { id: 'ACC-002', currency: 'BHD', opening: '0.000' },
]);

export const EVENTS: readonly LedgerEvent[] = Object.freeze([
  { id: 'E1', bookingDay: 1, type: 'CREDIT', account: 'ACC-001', currency: 'AED', amount: '1,200.00', valueDay: 1 },
  { id: 'E2', bookingDay: 1, type: 'DEBIT', account: 'ACC-001', currency: 'AED', amount: '950.00', valueDay: 1 },
  { id: 'E3', bookingDay: 2, type: 'AUTHORIZATION', account: 'ACC-001', currency: 'AED', authId: 'Auth-A', amount: '200.00', valueDay: 2 },
  { id: 'E4', bookingDay: 3, type: 'CREDIT', account: 'ACC-001', currency: 'AED', amount: '400.00', valueDay: 3 },
  { id: 'E5', bookingDay: 4, type: 'SETTLEMENT', account: 'ACC-001', currency: 'AED', authId: 'Auth-A', amount: '185.00', valueDay: 4 },
  // Auth-Z has no preceding authorization event.
  { id: 'E6', bookingDay: 4, type: 'SETTLEMENT', account: 'ACC-001', currency: 'AED', authId: 'Auth-Z', amount: '180.00', valueDay: 4 },
  // Booked on Day 5 but value-dated Day 2: a back-valued debit.
  { id: 'E7', bookingDay: 5, type: 'DEBIT', account: 'ACC-001', currency: 'AED', amount: '620.00', valueDay: 2 },
  { id: 'E8', bookingDay: 5, type: 'AUTHORIZATION', account: 'ACC-001', currency: 'AED', authId: 'Auth-B', amount: '90.00', valueDay: 5 },
  { id: 'E9', bookingDay: 6, type: 'REVERSAL', account: 'ACC-001', currency: 'AED', reverses: 'E7', valueDay: 2 },
  // Booked on Day 5 but listed after E9 (Day 6): it arrives after Day 5 has closed.
  { id: 'E10', bookingDay: 5, type: 'CREDIT', account: 'ACC-002', currency: 'BHD', amount: '10.000', instalments: 3, valueDay: 5 },
] as LedgerEvent[]);
