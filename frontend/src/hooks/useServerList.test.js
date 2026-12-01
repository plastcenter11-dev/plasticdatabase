import { describe, it, expect } from 'vitest';
import { listParams } from './useServerList';
import { pageOf } from './usePaged';

describe('listParams', () => {
  it('sends only the filters that are set', () => {
    expect(listParams({ search: '', status: 'pending', from: '', party_id: null, item_id: undefined, limit: 0 })).toEqual({ status: 'pending', limit: 0 });
  });
});

describe('a list that opens on its newest rows', () => {
  it('a page beyond the end is the last page', () => {
    const rows = Array.from({ length: 250 }, (_, i) => i + 1);
    const view = pageOf(rows, Infinity, 100);
    expect([view.page, view.pages, view.rows[0], view.rows.at(-1)]).toEqual([3, 3, 201, 250]);
  });

  it('an empty list is still page 1', () => {
    expect(pageOf([], Infinity, 100)).toEqual({ rows: [], page: 1, pages: 1, start: 0 });
  });
});
