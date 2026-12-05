import { describe, expect, test } from 'vitest';
import { fmtDate, parseTypedDate } from './dates';

describe('dates are shown day/month/year', () => {
  test.each([
    ['2026-12-05', '05/12/2026'], ['2026-12-05T00:00:00.000Z', '05/12/2026'], ['', ''], [null, ''], [undefined, ''], ['غير معروف', 'غير معروف'],
  ])('%s -> %s', (v, out) => expect(fmtDate(v)).toBe(out));
});

describe('what a person types becomes a date, or is refused', () => {
  test.each([
    ['05/12/2026', '2026-12-05'], ['5/12/2026', '2026-12-05'], ['5-12-2026', '2026-12-05'], ['5.12.26', '2026-12-05'],
    ['05122026', '2026-12-05'], ['051226', '2026-12-05'], ['٠٥/١٢/٢٠٢٦', '2026-12-05'], ['29/02/2028', '2028-02-29'],
  ])('%s -> %s', (t, iso) => expect(parseTypedDate(t)).toBe(iso));

  test('day and month alone: this year', () => expect(parseTypedDate('5/12', 2027)).toBe('2027-12-05'));

  test.each(['31/04/2026', '29/02/2026', '00/12/2026', '05/13/2026', '12/31', 'abc', '', '5/12/2026/1x'])('%s is refused', (t) => {
    expect(parseTypedDate(t)).toBeNull();
  });

  test('12/05/2026 is 12 May, never read month-first', () => expect(parseTypedDate('12/05/2026')).toBe('2026-05-12'));
});
