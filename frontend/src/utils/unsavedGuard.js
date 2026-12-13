// Closing an entry screen (the × or «إلغاء») after something was typed in it asks first, so a long invoice is not
// lost by one wrong click. The Modal marks its card `data-dirty` when the user changes a field; this file decides
// when a click or a page unload has to be stopped.

export const CANCEL_TEXT = 'إلغاء';
export const WARNING = 'فيه بيانات اتكتبت ولسه ما اتحفظتش. تقفل الشاشة وتفقدها؟';

// the click was on a button that closes an entry screen: the × of the Modal, or a button that says exactly «إلغاء»
export function isCloseButton(el) {
  const btn = el?.closest?.('button');
  if (!btn) return null;
  if (btn.hasAttribute('data-modal-close')) return btn;
  return (btn.textContent || '').trim() === CANCEL_TEXT ? btn : null;
}

// the entry screen card (with unsaved changes) a close button belongs to, or null
export function dirtyScreenOf(btn) {
  const card = btn?.closest?.('[data-modal-card]');
  return card && card.hasAttribute('data-dirty') ? card : null;
}

// true when this click must be swallowed because the user said "no, keep it open"
export function blockClick(el, ask = (msg) => window.confirm(msg)) {
  const btn = isCloseButton(el);
  if (!btn || !dirtyScreenOf(btn)) return false;
  return !ask(WARNING);
}

export function anyUnsaved(doc = globalThis.document) {
  return !!doc?.querySelector?.('[data-modal-card][data-dirty]');
}

export function installUnsavedGuard(doc = globalThis.document, win = globalThis.window) {
  // document capture runs before React's own handlers, so stopping here keeps the screen open
  doc.addEventListener('click', (e) => {
    if (blockClick(e.target)) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  win.addEventListener('beforeunload', (e) => {
    if (anyUnsaved(doc)) { e.preventDefault(); e.returnValue = ''; }
  });
}
