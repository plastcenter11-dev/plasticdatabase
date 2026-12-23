import { describe, test, expect } from 'vitest';
import { createVersionStore, keyOfUrl } from './recordVersions';

const T1 = '2026-12-23T10:00:00.000Z';
const T2 = '2026-12-23T10:05:00.000Z';

describe('keyOfUrl', () => {
  test('paths, queries and the api prefix', () => {
    expect(keyOfUrl('/customers/5')).toBe('customers/5');
    expect(keyOfUrl('/customers/5?x=1')).toBe('customers/5');
    expect(keyOfUrl('/finance/cash-receipts/7/')).toBe('finance/cash-receipts/7');
    expect(keyOfUrl('/api/items/3')).toBe('items/3');
  });
});

describe('record versions', () => {
  test('a list is remembered and a form opened afterwards sends the version it saw', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }, { id: 6, updatedAt: T2 }]);
    s.openWindow();
    expect(s.versionFor('put', '/customers/5')).toBe(T1);
    expect(s.versionFor('put', '/customers/6')).toBe(T2);
  });

  test('a list loaded while the window is open does not make the old form look current', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }]);
    s.openWindow();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T2 }]);     // somebody else changed it, a dropdown reloaded the list
    expect(s.versionFor('put', '/customers/5')).toBe(T1);
  });

  test('the form loading the record itself after opening refreshes it', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/sales-invoices', [{ id: 9, updatedAt: T1 }]);
    s.openWindow();
    s.noteResponse('get', '/sales-invoices/9', { id: 9, updatedAt: T2, items: [] });
    expect(s.versionFor('put', '/sales-invoices/9')).toBe(T2);
  });

  test('paged lists (rows) are understood', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/sales-invoices?page=2', { rows: [{ id: 1, updatedAt: T1 }], total: 40 });
    s.openWindow();
    expect(s.versionFor('put', '/sales-invoices/1')).toBe(T1);
  });

  test('nothing open, nothing known, other methods: nothing is sent', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }]);
    expect(s.versionFor('put', '/customers/5')).toBeNull();               // no window open
    s.openWindow();
    expect(s.versionFor('put', '/customers/99')).toBeNull();              // never seen
    expect(s.versionFor('post', '/customers/5')).toBeNull();
    expect(s.versionFor('get', '/customers/5')).toBeNull();
  });

  test('the first window that is still open decides (a quick-add over a form does not change it)', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }]);
    const main = s.openWindow();
    s.noteResponse('get', '/customers/5', { id: 5, updatedAt: T2 });
    s.openWindow();                                                       // quick-add
    expect(s.versionFor('put', '/customers/5')).toBe(T2);
    s.closeWindow(main);
    expect(s.versionFor('put', '/customers/5')).toBe(T2);                 // the quick-add window was opened after the refresh
  });

  test('after a successful save the open window can save again; a save without a version in the answer forgets it', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }]);
    s.openWindow();
    s.noteResponse('put', '/customers/5', { id: 5, updatedAt: T2 });
    expect(s.versionFor('put', '/customers/5')).toBe(T2);
    s.noteResponse('put', '/customers/5', { message: 'ok' });
    expect(s.versionFor('put', '/customers/5')).toBeNull();               // not checked rather than wrongly refused
  });

  test('a deleted record is forgotten; closing windows cleans up', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/customers', [{ id: 5, updatedAt: T1 }]);
    const w = s.openWindow();
    s.noteResponse('delete', '/customers/5', {});
    expect(s.versionFor('put', '/customers/5')).toBeNull();
    s.closeWindow(w);
    expect(s._size().windows).toBe(0);
  });

  test('records without updatedAt, or lists of something else, are ignored', () => {
    const s = createVersionStore();
    s.noteResponse('get', '/reports/summary', { total: 5 });
    s.noteResponse('get', '/customers', [{ id: 5 }]);
    s.openWindow();
    expect(s.versionFor('put', '/customers/5')).toBeNull();
  });
});
