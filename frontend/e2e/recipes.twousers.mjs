// Two people working on the same record from their own screens (their own browser tab and account).
//   1. somebody posts the invoice while another has its edit form open: the late save is refused, nothing changes
//   2. somebody deletes the record while another has its edit form open: the late save is refused, nothing comes back
//   3. both edit the same record from forms opened before either saved: the second save is REFUSED («اتعدّل من شخص تاني»,
//      the form stays open) instead of silently wiping the first person's change; reopened, it works and keeps both changes
//   4. the same for a draft invoice; 5. saving the same record twice in a row is never a false conflict; 6. a balance
//      moving meanwhile (a receipt for the customer) is not a conflict

import { goto, field, cell, save, sleep, eventually, watch } from './lib.mjs';
import { rowAction, search } from './recipes.editdelete.mjs';
import { makeAdmin } from './recipes.session.mjs';

const toastText = (page) => page.evaluate(() => [...document.querySelectorAll('.Toastify__toast--error')].map(t => t.textContent.trim()).join(' | '));
const formOpen = (page) => page.evaluate(() => !!document.querySelector('[data-modal-card]'));

// the second person: another account, in a tab of their own
async function secondUser(c) {
  const who = await makeAdmin(c);
  const page = await c.browser.newPage();
  await page.evaluateOnNewDocument((token, user) => { sessionStorage.setItem('token', token); sessionStorage.setItem('user', JSON.stringify(user)); }, who.token, who.user);
  page.on('dialog', (d) => d.accept());
  return { who, page, w: watch(page), close: async () => { await page.close().catch(() => {}); await c.api('DELETE', `/users/${who.id}`).catch(() => {}); } };
}

const draftInvoice = (c, no, customer) => c.api('POST', '/sales-invoices', {
  customer_id: customer.id, warehouse_id: c.w1.id, invoice_no: no, date: c.today, tax_rate: 0,
  items: [{ item_id: c.items.a.id, quantity: 5, weight: 50, price: 2, discount: 0 }],
});
const openEdit = async (page, base, path, text) => { await page.bringToFront(); await goto(page, base, path); await search(page, text); await rowAction(page, text, 'edit'); };
const invoice = async (c, id) => (await c.api('GET', `/sales-invoices/${id}`));
// what a recipe leaves behind is removed again (names do not start with «E2E عميل»: other recipes pick the first such customer)
const cleanup = async (c, { invoiceId, customerId }) => {
  if (invoiceId) await c.api('DELETE', `/sales-invoices/${invoiceId}`).catch(() => {});
  if (customerId) await c.api('DELETE', `/customers/${customerId}`).catch(() => {});
};

export const twoUsersRecipes = [
  {
    name: 'مستخدمين: واحد رحّل الفاتورة وتاني فاتح تعديلها',
    async run(c) {
      let owner = null, invoiceId = null;
      const b = await secondUser(c);
      try {
        const no = 'E2E-CC-' + Date.now();
        owner = await c.api('POST', '/customers', { name: 'E2E مشترك فاتورة ' + Date.now() });
        const inv = await draftInvoice(c, no, owner);
        invoiceId = inv.id;
        await openEdit(c.page, c.base, '/sales-invoices', no);                       // the first person has the edit form open
        const post = await fetch(`${c.apiUrl}/api/sales-invoices/${inv.id}/post`, { method: 'POST', headers: { Authorization: 'Bearer ' + b.who.token, 'Content-Type': 'application/json' }, body: '{}' });
        if (post.status !== 200) throw new Error('the second person could not post: ' + post.status);
        const posted = await invoice(c, inv.id);

        await c.page.bringToFront();
        await field(c.page, 'المدفوع', 30);                                          // ...and saves late
        let refused = '';
        try { await save(c.page, c.w); } catch (e) { if (/timed out|Target closed/i.test(e.message)) throw e; refused = e.message; }
        if (!refused) throw new Error('a save on an invoice that was posted meanwhile should be refused');
        const after = await invoice(c, inv.id);
        if (after.status !== 'posted' || Number(after.paid) !== Number(posted.paid) || Number(after.total) !== Number(posted.total)) throw new Error('the posted invoice was changed by the late save');
        if (!(await formOpen(c.page))) throw new Error('the form closed on a refused save: the typed data would be lost');
      } finally { await b.close(); await cleanup(c, { invoiceId, customerId: owner && owner.id }); }
    },
  },
  {
    name: 'مستخدمين: واحد حذف العميل وتاني فاتح تعديله',
    async run(c) {
      const b = await secondUser(c);
      try {
        const name = 'E2E متحذف ' + Date.now();
        const cust = await c.api('POST', '/customers', { name });
        await openEdit(c.page, c.base, '/customers', name);
        const del = await fetch(`${c.apiUrl}/api/customers/${cust.id}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + b.who.token } });
        if (del.status >= 300) throw new Error('the second person could not delete: ' + del.status);

        await c.page.bringToFront();
        await field(c.page, 'الهاتف', '0111222');
        let refused = '';
        try { await save(c.page, c.w); } catch (e) { if (/timed out|Target closed/i.test(e.message)) throw e; refused = e.message; }
        if (!refused) throw new Error('saving a customer that was deleted meanwhile should be refused');
        const list = await c.api('GET', '/customers');
        if (list.some(x => x.id === cust.id || x.name === name)) throw new Error('the deleted customer came back after the late save');
        if (!(await formOpen(c.page))) throw new Error('the form closed on a refused save');
      } finally { await b.close(); }
    },
  },
  {
    name: 'مستخدمين: اتنين فاتحين نفس العميل، التاني يتمنع من مسح تعديل الأول',
    async run(c) {
      let custId = null;
      const b = await secondUser(c);
      try {
        const stamp = String(Date.now());
        const name = 'E2E مشترك ' + stamp;
        const cust = await c.api('POST', '/customers', { name, phone: '0100' });
        custId = cust.id;
        await openEdit(c.page, c.base, '/customers', name);                          // first person: opens, will change the phone
        await openEdit(b.page, c.base, '/customers', name);                          // second person: opens the same record, will rename it
        await sleep(1100);                                                           // updated times are whole seconds

        await c.page.bringToFront();
        await field(c.page, 'الهاتف', '0222');
        await save(c.page, c.w);
        const renamed = name + ' (معدل)';
        await b.page.bringToFront();
        await field(b.page, 'اسم العميل', renamed);
        let refused = '';
        try { await save(b.page, b.w); } catch (e) { if (/timed out|Target closed/i.test(e.message)) throw e; refused = e.message; }
        if (!refused.includes('اتعدّل من شخص تاني')) throw new Error('the second, older form should be refused with the «اتعدّل من شخص تاني» message, got: ' + (refused || 'it was saved'));
        if (!(await formOpen(b.page))) throw new Error('the form closed on the refused save: what the second person typed would be lost');
        let now = (await c.api('GET', '/customers')).find(x => x.id === cust.id);
        if (now.phone !== '0222' || now.name !== name) throw new Error('after the refused save the record should be the first person\'s: ' + JSON.stringify({ name: now.name, phone: now.phone }));

        // the second person opens it again (now showing the first change) and repeats the rename: both changes are kept
        await openEdit(b.page, c.base, '/customers', name);
        await field(b.page, 'اسم العميل', renamed);
        await save(b.page, b.w);
        now = (await c.api('GET', '/customers')).find(x => x.id === cust.id);
        if (now.name !== renamed || now.phone !== '0222') throw new Error('both changes should be there: ' + JSON.stringify({ name: now.name, phone: now.phone }));
      } finally { await b.close(); await cleanup(c, { customerId: custId }); }
    },
  },
  {
    name: 'مستخدمين: اتنين فاتحين نفس مسودة الفاتورة، التاني يتمنع والإجماليات مظبوطة',
    async run(c) {
      let invoiceId = null;
      const b = await secondUser(c);
      try {
        const no = 'E2E-CC2-' + Date.now();
        const inv = await draftInvoice(c, no, c.customer);
        invoiceId = inv.id;
        await openEdit(c.page, c.base, '/sales-invoices', no);
        await openEdit(b.page, c.base, '/sales-invoices', no);
        await sleep(1100);

        await c.page.bringToFront();
        await cell(c.page, 0, 0, 3, 3);                                              // first: price 2 -> 3
        await save(c.page, c.w);
        await b.page.bringToFront();
        await field(b.page, 'المدفوع', 20);                                          // second (older form): paid 20
        let refused = '';
        try { await save(b.page, b.w); } catch (e) { if (/timed out|Target closed/i.test(e.message)) throw e; refused = e.message; }
        if (!refused.includes('اتعدّل من شخص تاني')) throw new Error('the second, older form should be refused, got: ' + (refused || 'it was saved'));
        let now = await invoice(c, inv.id);
        if (Number(now.items[0].price) !== 3 || Number(now.paid) !== 0) throw new Error('the first person\'s price change must stay and nothing of the refused save: ' + JSON.stringify({ price: now.items[0].price, paid: now.paid }));

        await openEdit(b.page, c.base, '/sales-invoices', no);                       // opened again: shows price 3
        await field(b.page, 'المدفوع', 20);
        await save(b.page, b.w);
        now = await invoice(c, inv.id);
        const net = now.items.reduce((s, l) => s + Number(l.total), 0);
        if (Number(now.items[0].price) !== 3 || Number(now.paid) !== 20) throw new Error('both changes should be there: ' + JSON.stringify({ price: now.items[0].price, paid: now.paid }));
        if (Math.abs(Number(now.subtotal) - net) > 0.005 || Math.abs(Number(now.remaining) - (Number(now.total) - Number(now.paid))) > 0.005) throw new Error('the totals do not add up');
      } finally { await b.close(); await cleanup(c, { invoiceId }); }
    },
  },
  {
    name: 'مستخدمين: حفظ نفس السجل مرتين ورا بعض مش تعارض',
    async run(c) {
      const name = 'E2E متكرر ' + Date.now();
      const cust = await c.api('POST', '/customers', { name, phone: '1' });
      try {
        await openEdit(c.page, c.base, '/customers', name);
        await sleep(1100);
        await field(c.page, 'الهاتف', '2');
        await save(c.page, c.w);
        await sleep(1500);                                                           // the list reloads after the save
        await sleep(1100);
        await search(c.page, name);
        await rowAction(c.page, name, 'edit');                                       // the same screen, no reload: edit again
        await field(c.page, 'الهاتف', '3');
        await save(c.page, c.w);
        if ((await c.api('GET', '/customers')).find(x => x.id === cust.id).phone !== '3') throw new Error('the second save of the same record was not kept');
      } finally { await cleanup(c, { customerId: cust.id }); }
    },
  },
  {
    name: 'مستخدمين: رصيد العميل اتحرك وأنا فاتح تعديله مش تعارض',
    async run(c) {
      const name = 'E2E رصيد ' + Date.now();
      const cust = await c.api('POST', '/customers', { name, phone: '1' });
      let receipt = null;
      try {
        await openEdit(c.page, c.base, '/customers', name);
        await sleep(1100);
        receipt = await c.api('POST', '/finance/cash-receipts', { customer_id: cust.id, amount: 100, date: c.today, payment_method: 'نقدي' });   // somebody else takes a payment
        await field(c.page, 'الهاتف', '9');
        await save(c.page, c.w);
        const now = (await c.api('GET', '/customers')).find(x => x.id === cust.id);
        if (now.phone !== '9' || Number(now.balance) !== -100) throw new Error('phone and the new balance should both be right: ' + JSON.stringify({ phone: now.phone, balance: now.balance }));
      } finally {
        if (receipt) await c.api('DELETE', `/finance/cash-receipts/${receipt.id}`).catch(() => {});
        await c.api('DELETE', '/customers/' + cust.id).catch(() => {});
      }
    },
  },
];
