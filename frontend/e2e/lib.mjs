// Helpers for the browser smoke tests: drive the real forms the way a person does
// (open the screen, fill the labelled fields, save) and report what the app did.

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The scope a field lives in: the open modal, else the whole page.
const SCOPE = '[data-enter-scope]';

export async function goto(page, base, path) {
  await page.goto(base + path, { waitUntil: 'networkidle0' });
  await sleep(300);
}

// click the first visible button / link whose text contains `text`
export async function clickText(page, text, { within = null, selector = 'button' } = {}) {
  const handle = await page.evaluateHandle((text, within, selector) => {
    const root = within ? document.querySelector(within) : document;
    if (!root) return null;
    const visible = (el) => el.getClientRects().length > 0 && !el.disabled;
    return [...root.querySelectorAll(selector)].find(el => visible(el) && el.textContent.replace(/\s+/g, ' ').includes(text)) || null;
  }, text, within, selector);
  const el = handle.asElement();
  if (!el) throw new Error(`no visible ${selector} with text "${text}"${within ? ` inside ${within}` : ''}`);
  await el.click();
  await sleep(250);
}

// mark the control that belongs to a <label> inside the open modal and return a handle to it
async function controlFor(page, label, nth = 0) {
  const handle = await page.evaluateHandle((SCOPE, label, nth) => {
    const scope = document.querySelector(SCOPE) || document;
    const clean = (t) => t.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    const labels = [...scope.querySelectorAll('label')].filter(l => clean(l.textContent) === label || clean(l.textContent).startsWith(label));
    const l = labels[nth];
    if (!l) return null;
    // the control sits after the label inside the same wrapper (possibly inside a nested row)
    let box = l.parentElement;
    for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
      const c = [...box.querySelectorAll('input, select, textarea')].find(el => l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && el.type !== 'hidden');
      if (c) return c;
    }
    return null;
  }, SCOPE, label, nth);
  const el = handle.asElement();
  if (!el) throw new Error(`no field labelled "${label}" in the open form`);
  return el;
}

async function setValue(page, el, value) {
  // A date field is the DateInput component: the visible box takes day/month/year text, and next to it sits the
  // browser's own (hidden) date input that takes yyyy-mm-dd, the way the tests give dates. Fill that one.
  const picker = await el.evaluateHandle(e => (e.type === 'text' && e.parentElement?.querySelector('input[type="date"][aria-hidden="true"]')) || null);
  if (picker.asElement()) el = picker.asElement();
  const kind = await el.evaluate(e => (e.tagName === 'SELECT' ? 'native-select' : e.classList.contains('erp-select') ? 'search-select' : e.type));
  if (kind === 'native-select') {
    await el.select(String(value));
  } else if (kind === 'search-select') {
    await el.click();
    await sleep(150);
    await el.type(String(value), { delay: 15 });
    await sleep(200);
    await page.keyboard.press('Enter'); // picks the first match
    await sleep(200);
  } else if (kind === 'date') {
    await el.evaluate((e, v) => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(e, v);
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }, String(value));
  } else if (kind === 'checkbox') {
    const checked = await el.evaluate(e => e.checked);
    if (checked !== Boolean(value)) await el.click();
  } else {
    // number / text: set the value the way React expects, then notify it
    await el.evaluate((e, v) => {
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v);
      e.dispatchEvent(new Event('input', { bubbles: true }));
      e.dispatchEvent(new Event('change', { bubbles: true }));
    }, String(value));
  }
}

// fill the field labelled `label` (same-label fields: pass nth)
export async function field(page, label, value, nth = 0) {
  const el = await controlFor(page, label, nth);
  await setValue(page, el, value);
}

// the text a labelled field currently shows (e.g. the chosen option of a dropdown)
export async function fieldValue(page, label, nth = 0) {
  // an open dropdown shows what is being typed, not the chosen option: close any open one first
  await page.evaluate(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
  await sleep(200);
  const el = await controlFor(page, label, nth);
  return el.evaluate(e => e.value);
}

// a cell of the lines table inside the open form (rows and columns count from 0)
export async function cell(page, tableIndex, row, col, value) {
  const handle = await page.evaluateHandle((SCOPE, tableIndex, row, col) => {
    const scope = document.querySelector(SCOPE) || document;
    const table = scope.querySelectorAll('table')[tableIndex];
    const tr = table && table.querySelectorAll('tbody tr')[row];
    const td = tr && tr.querySelectorAll('td')[col];
    return td ? td.querySelector('input, select, textarea') : null;
  }, SCOPE, tableIndex, row, col);
  const el = handle.asElement();
  if (!el) throw new Error(`no input at table ${tableIndex}, row ${row}, column ${col}`);
  await setValue(page, el, value);
}

export async function rowCount(page, tableIndex) {
  return page.evaluate((SCOPE, tableIndex) => {
    const scope = document.querySelector(SCOPE) || document;
    const table = scope.querySelectorAll('table')[tableIndex];
    return table ? table.querySelectorAll('tbody tr').length : 0;
  }, SCOPE, tableIndex);
}

// Save the open form with its submit button and report what happened: the app's
// own success toast, a closed form, or an error toast / failed request.
export async function save(page, watcher, label = 'حفظ') {
  watcher.reset();
  // the screens open now are marked, so a NEW empty screen opened after it ("save and new") can be told apart
  await page.evaluate((SCOPE) => document.querySelectorAll(SCOPE).forEach(s => s.setAttribute('data-e2e-saving', '')), SCOPE);
  await clickText(page, label, { within: SCOPE });
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const state = await page.evaluate((SCOPE) => ({
      error: [...document.querySelectorAll('.Toastify__toast--error')].map(t => t.textContent.trim()),
      success: [...document.querySelectorAll('.Toastify__toast--success')].map(t => t.textContent.trim()),
      open: !!document.querySelector(SCOPE),
    }), SCOPE);
    if (state.error.length) throw new Error(`error toast: ${state.error.join(' | ')}`);
    if (watcher.failed.length) throw new Error(`failed request: ${watcher.failed.join(' | ')}`);
    if (state.success.length || !state.open) { await sleep(300); await closeFreshScreen(page); return state.success[0] || ''; }
    await sleep(150);
  }
  throw new Error('the form neither closed nor showed a success message');
}

// After a new record is saved the app opens the same screen again, empty, for the next one (utils/saveAndNew.js).
// A test saves one record and goes on with the list behind it, so that fresh screen is closed, like a person would.
// The screen that was saved (marked above) is left alone if it is still open: e.g. a quick-add over a form.
async function closeFreshScreen(page) {
  // saveAndNew closes the saved screen and opens a new one a moment later: wait for that (at most ~1 s)
  let fresh = false;
  for (let i = 0; i < 8 && !fresh; i++) {
    fresh = await page.evaluate((SCOPE) => [...document.querySelectorAll(SCOPE)].some(s => !s.hasAttribute('data-e2e-saving')), SCOPE);
    if (!fresh) await sleep(125);
  }
  await page.evaluate((SCOPE) => {
    const scopes = [...document.querySelectorAll(SCOPE)];
    const fresh = scopes.filter(s => !s.hasAttribute('data-e2e-saving')).pop();
    scopes.forEach(s => s.removeAttribute('data-e2e-saving'));
    if (!fresh) return;
    const card = fresh.closest('[data-modal-card]') || fresh;
    const x = card.querySelector('[data-modal-close]');
    if (x) x.click();
  }, SCOPE);
  if (fresh) await sleep(250);
}

// After an action that is not a form save (posting, confirming): wait a moment and
// fail if the app showed an error toast or a request failed.
export async function settle(page, watcher, ms = 900) {
  await sleep(ms);
  const errors = await page.evaluate(() => [...document.querySelectorAll('.Toastify__toast--error')].map(t => t.textContent.trim()));
  if (errors.length) throw new Error(`error toast: ${errors.join(' | ')}`);
  if (watcher.failed.length) throw new Error(`failed request: ${watcher.failed.join(' | ')}`);
}

// collects failed /api responses and page errors while a recipe runs
export function watch(page) {
  const w = { failed: [], pageErrors: [], reset() { this.failed = []; this.pageErrors = []; } };
  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/') || res.status() < 400) return;
    let detail = '';
    try { detail = (await res.json()).error || ''; } catch { /* not json */ }
    w.failed.push(`${res.request().method()} ${url.split('/api/')[1]} -> ${res.status()} ${detail}`.trim());
  });
  page.on('pageerror', (e) => w.pageErrors.push(e.message));
  return w;
}

// Re-run `check` until it returns a truthy value (the app may still be saving when
// a click returns). Throws `what` if it never does within `ms`.
export async function eventually(check, what, ms = 8000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error(what);
    await sleep(400);
  }
}

// Dates are shown day/month/year (utils/dates.js fmtDate): 10/04/2026 -> 2026-04-10, so tests can compare with the
// yyyy-mm-dd they sent. Anything else (an opening-balance row's text) is returned unchanged.
export const isoDate = (s) => {
  const m = String(s ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : s;
};
