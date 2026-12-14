// Group 3 of the gaps found on 2026-12-14: the settings / admin screens no recipe opened before.
//   the audit log, the integrity check, the wipe screen's password guard, an admin's removable powers on the users
//   screen, and the two statement screens (the merged «كشف حساب» and the customer statement summary).
// Record protection and unlocking are covered in recipes.options.mjs.

import { goto, clickText, field, save, sleep, eventually } from './lib.mjs';

const pageText = (page) => page.evaluate(() => document.body.innerText);
const errorToast = (page) => page.evaluate(() => [...document.querySelectorAll('.Toastify__toast--error')].map(t => t.textContent.trim()).join(' | '));

// a request as another user (signs in with a username and password, the way the login screen does)
async function asUser(c, username, password) {
  const r = await fetch(`${c.apiUrl}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) });
  const body = await r.json();
  if (!r.ok) throw new Error(`could not sign in as ${username}: ${body.error || r.status}`);
  return async (method, url, data) => {
    const res = await fetch(`${c.apiUrl}/api${url}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${body.token}` }, body: data ? JSON.stringify(data) : undefined });
    return res.status;
  };
}

export const group3Recipes = [
  {
    name: 'سجل العمليات: البحث والفلترة بنوع العملية',
    async run(c) {
      const name = 'E2E سجل ' + Date.now();
      await c.api('POST', '/customers', { name });
      await goto(c.page, c.base, '/settings/audit-log');
      await field(c.page, 'بحث في البيان', name);
      await clickText(c.page, 'بحث');
      await eventually(async () => c.page.evaluate((n) => [...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(n) && r.textContent.includes('إضافة')), name),
        'adding a customer should show in the audit log as «إضافة» with its name');
      // the same search limited to deletes: the row is gone
      await field(c.page, 'العملية', 'delete');
      await clickText(c.page, 'بحث');
      await sleep(800);
      const stillThere = await c.page.evaluate((n) => [...document.querySelectorAll('tbody tr')].some(r => r.textContent.includes(n)), name);
      if (stillThere) throw new Error('filtering on «حذف» should hide the «إضافة» row');
    },
  },
  {
    name: 'فحص سلامة الحسابات من الشاشة',
    async run(c) {
      const report = await c.api('GET', '/integrity');
      await goto(c.page, c.base, '/settings/integrity');
      await clickText(c.page, 'ابدأ الفحص');
      await eventually(async () => /سليمة|لا توجد أخطاء|توجد أخطاء في البيانات/.test(await pageText(c.page)), 'the check did not show a result');
      const text = await pageText(c.page);
      const expected = report.errors ? 'توجد أخطاء في البيانات' : report.warnings ? 'لا توجد أخطاء' : 'الحسابات والمخازن سليمة';
      if (!text.includes(expected)) throw new Error(`the screen should say «${expected}» (errors ${report.errors}, warnings ${report.warnings})`);
      const rows = await c.page.evaluate(() => document.querySelectorAll('tbody tr').length);
      if (rows < report.results.length) throw new Error(`the screen lists ${rows} checks, the server ran ${report.results.length}`);
    },
  },
  {
    name: 'مسح كل البيانات: كلمة مرور غلط ترفض ولا تمسح شيء',
    async run(c) {
      const before = await c.api('GET', '/wipe');
      const customers = (await c.api('GET', '/customers')).length;
      await goto(c.page, c.base, '/settings/wipe-data');
      if (!(await pageText(c.page)).includes(String(before.total_rows))) throw new Error(`the screen should show the ${before.total_rows} records that would be deleted`);
      const box = await c.page.$('input[type="password"]');
      if (!box) throw new Error('no password box on the wipe screen');
      await box.type('this-is-not-the-password', { delay: 5 });
      const ok = await c.page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => x.classList.contains('erp-btn-danger') && !x.disabled); if (b) b.click(); return !!b; });
      if (!ok) throw new Error('the wipe button did not become active after typing a password');
      await eventually(async () => (await errorToast(c.page)).length > 0, 'a wrong password should show an error');
      const after = await c.api('GET', '/wipe');
      if (after.total_rows !== before.total_rows) throw new Error(`a wrong password must delete nothing (${before.total_rows} -> ${after.total_rows})`);
      if ((await c.api('GET', '/customers')).length !== customers) throw new Error('customers changed after a refused wipe');
    },
  },
  {
    name: 'صلاحيات المسؤول: منع إضافة سنة مالية لمسؤول معيّن',
    async run(c) {
      const username = 'e2e_admin_' + Date.now().toString().slice(-6);
      const password = 'Admin-pass-1';
      await goto(c.page, c.base, '/users');
      await clickText(c.page, 'إضافة مستخدم');
      await field(c.page, 'اسم المستخدم', username);
      await field(c.page, 'كلمة المرور', password);
      await field(c.page, 'الدور', 'admin');
      await sleep(300);
      // untick «إضافة سنة مالية جديدة» only
      const unticked = await c.page.evaluate(() => {
        const l = [...document.querySelectorAll('[data-enter-scope] label')].find(x => x.textContent.trim() === 'إضافة سنة مالية جديدة');
        const box = l && l.querySelector('input[type="checkbox"]');
        if (!box || !box.checked) return false;
        box.click();
        return true;
      });
      if (!unticked) throw new Error('no ticked «إضافة سنة مالية جديدة» box for a new admin');
      await save(c.page, c.w, 'حفظ');
      await eventually(async () => (await c.api('GET', '/users')).some(u => u.username === username), 'the new admin was not saved');
      const saved = (await c.api('GET', '/users')).find(u => u.username === username);
      if (JSON.stringify(saved.permissions?.admin_deny || []) !== JSON.stringify(['year_create'])) throw new Error('admin_deny should be exactly [year_create], it is ' + JSON.stringify(saved.permissions?.admin_deny));
      await eventually(async () => (await pageText(c.page)).includes('ما عدا: إضافة سنة مالية جديدة'), 'the users list should say «كل الصلاحيات ما عدا: إضافة سنة مالية جديدة»');

      // as that admin: adding a year is refused, everything else still works
      const as = await asUser(c, username, password);
      if (await as('POST', '/financial-years', { name: 'E2E ممنوع', start_date: '2031-01-01', end_date: '2031-12-31' }) !== 403) throw new Error('the restricted admin could add a year');
      if (await as('GET', '/financial-years') !== 200) throw new Error('the restricted admin should still see the years');
      if (await as('GET', '/customers') !== 200) throw new Error('the restricted admin lost an ordinary screen');
      await c.api('DELETE', `/users/${saved.id}`);
    },
  },
  {
    name: 'كشف حساب (الشاشة المجمعة) وكشف حساب عميل',
    async run(c) {
      // its own customer with one posted invoice (750) and a receipt (200): owes 550
      const customer = await c.api('POST', '/customers', { name: 'E2E كشف مجمع ' + Date.now() });
      const inv = await c.api('POST', '/sales-invoices', { customer_id: customer.id, warehouse_id: c.w1.id, date: c.today, tax_rate: 0, paid: 0, items: [{ item_id: c.items.a.id, quantity: 1, weight: 5, price: 150 }] });
      await c.api('POST', `/sales-invoices/${inv.id}/post`, {});
      await c.api('POST', '/finance/cash-receipts', { customer_id: customer.id, amount: 200, date: c.today, payment_method: 'نقدي' });
      const balance = Number((await c.api('GET', `/customers/${customer.id}`)).balance);
      if (balance !== 550) throw new Error('setup: the customer should owe 550, owes ' + balance);
      const shown = (n) => Number(n).toLocaleString('en-US');
      await goto(c.page, c.base, '/reports/statement');
      await field(c.page, 'الحساب', `${customer.name} — `);
      await eventually(async () => (await pageText(c.page)).includes('الرصيد النهائي'), 'the merged statement did not show the customer');
      if (!(await pageText(c.page)).includes('فاتورة')) throw new Error('the merged statement lists no invoice for a customer with invoices');

      await goto(c.page, c.base, '/reports/customer-statement-summary');
      await field(c.page, 'العميل', customer.name);
      await field(c.page, 'من', '2000-01-01');
      await eventually(async () => (await pageText(c.page)).includes('الرصيد النهائي'), 'the customer statement did not show');
      // over all dates the final balance is the customer's balance
      const finalRow = await c.page.evaluate(() => { const tr = [...document.querySelectorAll('tr')].find(r => r.textContent.includes('الرصيد النهائي')); return tr ? tr.innerText : ''; });
      if (!finalRow.includes(shown(Math.abs(balance)))) throw new Error(`the final row «${finalRow.replace(/\s+/g, ' ')}» should show the balance ${shown(Math.abs(balance))}`);
    },
  },
];
