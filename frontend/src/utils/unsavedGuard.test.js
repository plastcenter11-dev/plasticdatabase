import { describe, test, expect } from 'vitest';
import { isCloseButton, dirtyScreenOf, blockClick, anyUnsaved, WARNING } from './unsavedGuard';

// a tiny stand-in for DOM elements: only what the guard reads
const el = ({ tag = 'div', text = '', attrs = [], parent = null } = {}) => {
  const node = {
    tag, textContent: text, parent,
    hasAttribute: (a) => attrs.includes(a),
    closest(sel) {
      for (let n = this; n; n = n.parent) {
        if (sel === 'button' && n.tag === 'button') return n;
        if (sel === '[data-modal-card]' && n.hasAttribute('data-modal-card')) return n;
      }
      return null;
    },
  };
  return node;
};
const screen = (dirty) => el({ attrs: dirty ? ['data-modal-card', 'data-dirty'] : ['data-modal-card'] });

describe('isCloseButton', () => {
  test('the Modal × and a button that says إلغاء', () => {
    expect(isCloseButton(el({ tag: 'button', attrs: ['data-modal-close'] }))).not.toBeNull();
    expect(isCloseButton(el({ tag: 'button', text: ' إلغاء ' }))).not.toBeNull();
  });
  test('other buttons are not', () => {
    expect(isCloseButton(el({ tag: 'button', text: 'حفظ' }))).toBeNull();
    expect(isCloseButton(el({ tag: 'button', text: 'إلغاء الفاتورة' }))).toBeNull();
    expect(isCloseButton(el({ tag: 'div', text: 'إلغاء' }))).toBeNull();
    expect(isCloseButton(null)).toBeNull();
  });
  test('a click on something inside the button counts as the button', () => {
    const b = el({ tag: 'button', text: 'إلغاء' });
    expect(isCloseButton(el({ tag: 'span', parent: b }))).toBe(b);
  });
});

describe('blockClick', () => {
  const cancelIn = (s) => el({ tag: 'button', text: 'إلغاء', parent: s });
  test('a clean screen closes without asking', () => {
    let asked = false;
    expect(blockClick(cancelIn(screen(false)), () => { asked = true; return false; })).toBe(false);
    expect(asked).toBe(false);
  });
  test('a screen with typed data asks, and "no" keeps it open', () => {
    let msg = null;
    expect(blockClick(cancelIn(screen(true)), (m) => { msg = m; return false; })).toBe(true);
    expect(msg).toBe(WARNING);
  });
  test('answering yes lets it close', () => {
    expect(blockClick(cancelIn(screen(true)), () => true)).toBe(false);
  });
  test('a cancel button outside any entry screen is left alone', () => {
    expect(blockClick(el({ tag: 'button', text: 'إلغاء' }), () => false)).toBe(false);
  });
  test('the save button is never blocked', () => {
    expect(blockClick(el({ tag: 'button', text: 'حفظ', parent: screen(true) }), () => false)).toBe(false);
  });
});

describe('anyUnsaved', () => {
  test('looks for a dirty entry screen', () => {
    expect(anyUnsaved({ querySelector: (q) => (q.includes('data-dirty') ? {} : null) })).toBe(true);
    expect(anyUnsaved({ querySelector: () => null })).toBe(false);
  });
});

describe('dirtyScreenOf', () => {
  test('finds the screen only when dirty', () => {
    const s = screen(true); const b = el({ tag: 'button', parent: s });
    expect(dirtyScreenOf(b)).toBe(s);
    expect(dirtyScreenOf(el({ tag: 'button', parent: screen(false) }))).toBeNull();
  });
});
