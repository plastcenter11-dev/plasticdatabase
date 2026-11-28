import { describe, it, expect } from 'vitest';
import { pageOf, PAGE_SIZE } from './usePaged';

const list = (n) => Array.from({ length: n }, (_, i) => i + 1);

describe('pageOf', () => {
  it('shows one page of a long list', () => {
    const v = pageOf(list(120), 2);
    expect(v.rows).toEqual(list(120).slice(PAGE_SIZE, PAGE_SIZE * 2));
    expect([v.page, v.pages, v.start]).toEqual([2, 3, PAGE_SIZE]);
  });

  it('the last page holds what is left', () => {
    expect(pageOf(list(120), 3).rows).toEqual(list(120).slice(100));
  });

  it('a page beyond the end becomes the last one (rows were deleted)', () => {
    const v = pageOf(list(50), 4);
    expect([v.page, v.pages, v.rows.length]).toEqual([1, 1, 50]);
  });

  it('an empty list is one empty page', () => {
    expect(pageOf([], 1)).toEqual({ rows: [], page: 1, pages: 1, start: 0 });
  });

  it('every row is on exactly one page', () => {
    const rows = list(263);
    const all = Array.from({ length: pageOf(rows, 1).pages }, (_, i) => pageOf(rows, i + 1).rows).flat();
    expect(all).toEqual(rows);
  });
});
