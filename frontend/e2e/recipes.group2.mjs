// Group 2 of the gaps found on 2026-12-14: the data-entry helpers and the money screens no recipe opened before.
//   cash discounts (customer and supplier), a cash refund to a customer, quick-add of a customer / an item from
//   inside another form, the same / similar name warning, the "unsaved changes" question, and the red empty fields.

import { goto, clickText, field, fieldValue, save, sleep, eventually } from './lib.mjs';

const SCOPE = '[data-enter-scope]';

// the top-most open screen (a quick-add opens over the form it was called from)
async function topControl(page, label) {
  const h = await page.evaluateHandle((SCOPE, label) => {
    const scopes = [...document.querySelectorAll(SCOPE)];
    const scope = scopes[scopes.length - 1];
    if (!scope) return null;
    const clean = (t) => t.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
    const l = [...scope.querySelectorAll('label')].find(x => clean(x.textContent) === label || clean(x.textContent).startsWith(label));
    if (!l) return null;
    let box = l.parentElement;
    for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
      const c = [...box.querySelectorAll('input, select, textarea')].find(el => l.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING && el.type !== 'hidden');
      if (c) return c;
    }
    return null;
  }, SCOPE, label);
  const el = h.asElement();
  if (!el) throw new Error(`no field "${label}" in the top screen`);
  return el;
}
async function topField(page, label, value) {
  const el = await topControl(page, label);
  await el.evaluate((e, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v);
    e.dispatchEvent(new Event('input', { bubbles: true }));
  }, String(value));
  await sleep(150);
}
async function topClick(page, text) {
  const ok = await page.evaluate((SCOPE, text) => {
    const scopes = [...document.querySelectorAll(SCOPE)];
    const scope = scopes[scopes.length - 1];
    const b = scope && [...scope.querySelectorAll('button')].find(x => x.textContent.trim() === text);
    if (b) b.click();
    return !!b;
  }, SCOPE, text);
  if (!ok) throw new Error(`no "${text}" button in the top screen`);
  await sleep(500);
}
const openScreens = (page) => page.evaluate((SCOPE) => document.querySelectorAll(SCOPE).length, SCOPE);
const scopeText = (page) => page.evaluate((SCOPE) => [...document.querySelectorAll(SCOPE)].map(s => s.innerText).join('\n'), SCOPE);
const clickTitle = async (page, title) => {
  const ok = await page.evaluate((title) => { const b = [...document.querySelectorAll('button')].reverse().find(x => x.title === title); if (b) b.click(); return !!b; }, title);
  if (!ok) throw new Error(`no button titled "${title}"`);
  await sleep(500);
};

// run fn while the browser's confirm questions are answered by `answer` (true = OK) and recorded
async function withDialogs(page, answer, fn) {
  const asked = [];
  // run.mjs answers every question with OK (page.on('dialog', d => d.accept())); it is put back afterwards
  page.removeAllListeners('dialog');
  page.on('dialog', async (d) => { asked.push(d.message()); if (answer) await d.accept(); else await d.dismiss(); });
  try { await fn(asked); } finally {
    page.removeAllListeners('dialog');
    page.on('dialog', (dialog) => dialog.accept());
  }
  return asked;
}

// a customer who owes `owes` (a posted sales invoice of item A at 10 kg) and a supplier we owe `owe`
async function partiesWithBalances(c, tag, owes = 1000, owe = 500) {
  const customer = await c.api('POST', '/customers', { name: 'E2E خصم عميل ' + tag });
  const supplier = await c.api('POST', '/suppliers', { name: 'E2E خصم مورد ' + tag });
  const sale = await c.api('POST', '/sales-invoices', { customer_id: customer.id, warehouse_id: c.w1.id, date: c.today, tax_rate: 0, paid: 0, items: [{ item_id: c.items.a.id, quantity: 1, weight: 10, price: owes / 10 }] });
  await c.api('POST', `/sales-invoices/${sale.id}/post`, {});
  const buy = await c.api('POST', '/purchase-invoices', { supplier_id: supplier.id, warehouse_id: c.w1.id, date: c.today, tax_rate: 0, paid: 0, items: [{ item_id: c.items.a.id, quantity: 1, weight: 10, price: owe / 10 }] });
  await c.api('POST', `/purchase-invoices/${buy.id}/post`, {});
  return { customer, supplier };
}
const balanceOf = async (c, kind, id) => Number((await c.api('GET', `/${kind}/${id}`)).balance);

export const group2Recipes = [
  {
    name: 'خصم نقدي لعميل ولمورد: الرصيد ينزل، والحذف يرجّعه',
    async run(c) {
      const tag = Date.now();
      const { customer, supplier } = await partiesWithBalances(c, tag);
      if (await balanceOf(c, 'customers', customer.id) !== 1000) throw new Error('setup: the customer should owe 1000');

      await goto(c.page, c.base, '/cash-discounts');
      await clickText(c.page, 'خصم جديد');
      await field(c.page, 'العميل', customer.name);
      await field(c.page, 'مبلغ الخصم', 50);
      await save(c.page, c.w, 'حفظ');
      await eventually(async () => (await balanceOf(c, 'customers', customer.id)) === 950, 'a 50 discount should take the customer from 1000 to 950');

      // the supplier side of the same screen
      await clickText(c.page, 'خصم مورد');
      await sleep(500);
      await clickText(c.page, 'خصم جديد');
      await field(c.page, 'المورد', supplier.name);
      await field(c.page, 'مبلغ الخصم', 30);
      await save(c.page, c.w, 'حفظ');
      await eventually(async () => (await balanceOf(c, 'suppliers', supplier.id)) === 470, 'a 30 discount should take what we owe the supplier from 500 to 470');

      // deleting the supplier discount from the list puts the balance back
      const ok = await c.page.evaluate((name) => {
        const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(name));
        const b = tr && tr.querySelector('.erp-btn-danger');
        if (b) b.click();
        return !!b;
      }, supplier.name);
      if (!ok) throw new Error('the supplier discount is not in the list (no delete button on its row)');
      await eventually(async () => (await balanceOf(c, 'suppliers', supplier.id)) === 500, 'deleting the discount should put the supplier back at 500');
    },
  },
  {
    name: 'رد نقدية لعميل له رصيد دائن',
    async run(c) {
      const tag = Date.now();
      const customer = await c.api('POST', '/customers', { name: 'E2E رد نقدية ' + tag });
      // he paid 300 in advance: we owe him 300 (balance -300)
      await c.api('POST', '/finance/cash-receipts', { customer_id: customer.id, amount: 300, date: c.today, payment_method: 'نقدي' });
      if (await balanceOf(c, 'customers', customer.id) !== -300) throw new Error('setup: the customer balance should be -300');

      await goto(c.page, c.base, '/cash-payments');
      await clickText(c.page, 'دفع جديد');
      const picked = await c.page.evaluate(() => {
        const l = [...document.querySelectorAll('[data-enter-scope] label')].find(x => x.textContent.includes('عميل (رد فلوس)'));
        const r = l && l.querySelector('input[type="radio"]');
        if (r) r.click();
        return !!r;
      });
      if (!picked) throw new Error('no «عميل (رد فلوس)» choice on the payment screen');
      await sleep(300);
      await field(c.page, 'العميل', customer.name);
      await field(c.page, 'المبلغ', 300);
      await save(c.page, c.w, 'حفظ');
      await eventually(async () => (await balanceOf(c, 'customers', customer.id)) === 0, 'refunding 300 should bring the customer to 0');
      const listed = await c.page.evaluate((name) => [...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(name) && r.textContent.includes('رد نقدية')), customer.name);
      if (!listed) throw new Error('the refund row is not marked «عميل — رد نقدية» in the payments list');
    },
  },
  {
    name: 'إضافة سريعة لعميل من شاشة القبض',
    async run(c) {
      const name = 'E2E سريع عميل ' + Date.now();
      await goto(c.page, c.base, '/cash-receipts');
      const opened = await c.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /جديد/.test(x.textContent) && x.classList.contains('erp-btn-primary')); if (b) b.click(); return !!b; });
      if (!opened) throw new Error('no «new» button on the receipts screen');
      await sleep(500);
      await clickTitle(c.page, 'إضافة عميل جديد');
      if (await openScreens(c.page) < 2) throw new Error('the quick-add screen did not open over the receipt');
      await topField(c.page, 'الاسم', name);
      await topClick(c.page, 'حفظ');
      await eventually(async () => (await c.api('GET', '/customers')).some(x => x.name === name), 'the quick-added customer was not saved');
      if (await openScreens(c.page) !== 1) throw new Error('the quick-add screen should close and leave the receipt open');
      const chosen = await fieldValue(c.page, 'العميل');
      if (!chosen.includes(name)) throw new Error(`the new customer should be chosen on the receipt, it shows "${chosen}"`);
      await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); });
    },
  },
  {
    name: 'إضافة سريعة لصنف من فاتورة البيع',
    async run(c) {
      const tag = Date.now();
      await goto(c.page, c.base, '/sales-invoices');
      await clickText(c.page, 'فاتورة جديدة');
      await clickTitle(c.page, 'إضافة صنف جديد');
      await topField(c.page, 'الكود', 'E2E-QA-' + tag);
      await topField(c.page, 'اسم الصنف', 'E2E صنف سريع ' + tag);
      await topClick(c.page, 'حفظ واختيار');
      await eventually(async () => (await c.api('GET', '/items')).some(x => x.code === 'E2E-QA-' + tag), 'the quick-added item was not saved');
      const lineShows = await c.page.evaluate((code) => [...document.querySelectorAll('[data-enter-scope] tbody input.erp-select')].some(i => i.value.includes(code)), 'E2E-QA-' + tag);
      if (!lineShows) throw new Error('the new item should be chosen on the invoice line');
      await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); });
    },
  },
  {
    name: 'تنبيه الاسم المكرر والقريب عند إضافة عميل',
    async run(c) {
      const tag = Date.now();
      const base = 'E2E مكرر ' + tag;
      await c.api('POST', '/customers', { name: base });
      await goto(c.page, c.base, '/customers');
      await clickText(c.page, 'إضافة عميل');
      await field(c.page, 'اسم العميل', base);
      await sleep(400);
      if (!(await scopeText(c.page)).includes('مسجّل بنفس الاسم بالظبط')) throw new Error('no warning for a name that already exists');
      await field(c.page, 'اسم العميل', base + 'ه');
      await sleep(400);
      if (!(await scopeText(c.page)).includes('أسماء قريبة')) throw new Error('no «أسماء قريبة» hint for an almost-same name');
      // saving the exact same name asks first; answering "no" saves nothing
      await field(c.page, 'اسم العميل', base);
      const asked = await withDialogs(c.page, false, async () => { await clickText(c.page, 'حفظ', { within: SCOPE }); await sleep(800); });
      if (!asked.some(m => m.includes('بنفس الاسم'))) throw new Error('saving a duplicate name did not ask first');
      const same = (await c.api('GET', '/customers')).filter(x => x.name === base);
      if (same.length !== 1) throw new Error(`answering «no» must not save a second «${base}» (found ${same.length})`);
      await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); });
    },
  },
  {
    name: 'سؤال قبل قفل شاشة فيها بيانات لم تُحفظ',
    async run(c) {
      await goto(c.page, c.base, '/customers');
      await clickText(c.page, 'إضافة عميل');
      // nothing typed: closes without a question
      let asked = await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); await sleep(400); });
      if (asked.length) throw new Error('an untouched screen should close without asking');
      if (await openScreens(c.page)) throw new Error('the untouched screen did not close');
      // something typed: «إلغاء» asks; «no» keeps it open with the text, «yes» closes it
      await clickText(c.page, 'إضافة عميل');
      await field(c.page, 'اسم العميل', 'E2E مش محفوظ');
      asked = await withDialogs(c.page, false, async () => { await clickText(c.page, 'إلغاء'); await sleep(400); });
      if (!asked.length) throw new Error('closing a screen with typed data did not ask');
      if (!(await openScreens(c.page))) throw new Error('answering «no» must keep the screen open');
      if (await fieldValue(c.page, 'اسم العميل') !== 'E2E مش محفوظ') throw new Error('the typed name was lost after answering «no»');
      asked = await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); await sleep(400); });
      if (await openScreens(c.page)) throw new Error('answering «yes» should close the screen');
      if ((await c.api('GET', '/customers')).some(x => x.name === 'E2E مش محفوظ')) throw new Error('a closed screen must not save anything');
    },
  },
  {
    name: 'الخانات الناقصة تظهر بالأحمر عند الحفظ',
    async run(c) {
      await goto(c.page, c.base, '/cash-discounts');
      await clickText(c.page, 'خصم جديد');
      await clickText(c.page, 'حفظ', { within: SCOPE });
      await sleep(400);
      const red = await c.page.evaluate((SCOPE) => [...document.querySelector(SCOPE).querySelectorAll('.field-missing')].filter(e => e.matches(':invalid')).length, SCOPE);
      if (red < 2) throw new Error(`the empty party and amount should both turn red, ${red} did`);
      await field(c.page, 'مبلغ الخصم', 10);
      await sleep(200);
      const amountRed = await c.page.evaluate((SCOPE) => {
        const l = [...document.querySelector(SCOPE).querySelectorAll('label')].find(x => x.textContent.includes('مبلغ الخصم'));
        const i = l && l.parentElement.querySelector('input');
        return !!i && i.classList.contains('field-missing') && i.matches(':invalid');
      }, SCOPE);
      if (amountRed) throw new Error('the amount should stop being red once it is filled');
      await withDialogs(c.page, true, async () => { await clickText(c.page, 'إلغاء'); });
    },
  },
];
