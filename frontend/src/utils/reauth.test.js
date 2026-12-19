import { describe, test, expect } from 'vitest';
import { wantsInPlaceSignIn, createReauth } from './reauth';

const withModal = { querySelector: (q) => (q.includes('data-modal-card') ? {} : null) };
const noModal = { querySelector: () => null };
const err401 = (extra = {}) => ({ response: { status: 401 }, config: { url: '/sales-invoices', ...extra } });

describe('wantsInPlaceSignIn', () => {
  test('a refused request while a form window is open', () => {
    expect(wantsInPlaceSignIn(err401(), withModal)).toBe(true);
  });
  test('nothing open: the usual sign-in page', () => {
    expect(wantsInPlaceSignIn(err401(), noModal)).toBe(false);
  });
  test('other errors, the sign-in request itself, and a second try are not handled here', () => {
    expect(wantsInPlaceSignIn({ response: { status: 500 }, config: { url: '/x' } }, withModal)).toBe(false);
    expect(wantsInPlaceSignIn(err401({ url: '/auth/login' }), withModal)).toBe(false);
    expect(wantsInPlaceSignIn(err401({ _reauthTried: true }), withModal)).toBe(false);
    expect(wantsInPlaceSignIn({ response: { status: 401 } }, withModal)).toBe(false);
  });
});

describe('createReauth', () => {
  test('no dialog attached: answers "no" at once', async () => {
    expect(await createReauth().ask()).toBe(false);
  });
  test('requests refused together share one question and one answer', async () => {
    const r = createReauth();
    let opened = 0, settle;
    r.attach((fn) => { opened++; settle = fn; });
    const a = r.ask(), b = r.ask();
    expect(opened).toBe(1);
    settle(true);
    expect(await a).toBe(true);
    expect(await b).toBe(true);
  });
  test('giving up answers "no", and the next refusal asks again', async () => {
    const r = createReauth();
    let opened = 0, settle;
    r.attach((fn) => { opened++; settle = fn; });
    const a = r.ask(); settle(false);
    expect(await a).toBe(false);
    const b = r.ask(); settle(true);
    expect(await b).toBe(true);
    expect(opened).toBe(2);
  });
  test('a detached dialog is no longer used', async () => {
    const r = createReauth();
    const off = r.attach(() => { throw new Error('should not open'); });
    off();
    expect(await r.ask()).toBe(false);
  });
});
