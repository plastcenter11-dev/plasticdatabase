// Printing text that looks like code: every screen that builds a print page is given names, notes and numbers that
// contain HTML, and the printed page must show them as plain text: no element is created from them and nothing runs.

import { goto, clickText, sleep } from './lib.mjs';
import { search } from './recipes.editdelete.mjs';
import { printedWindow, rowPrint } from './recipes.print.mjs';

const HOSTILE = '<img src=x onerror="window.opener.__ran=1">';

// one of every record a print page shows, each text field carrying `extra`
export async function seedPrintData(c, tag, extra) {
  const text = (label) => `${tag} ${label} ${extra}`;
  const d = { tag, warehouse: text('مخزن'), customer: text('زبون'), supplier: text('مورد'), item: text('صنف'), rep: text('مندوب'), saleNo: `${tag}-S ${extra}`, buyNo: `${tag}-P ${extra}` };
  const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 1); return d.toLocaleDateString('en-CA'); })(); // calendar day, local clock
  const warehouse = await c.api('POST', '/warehouses', { name: d.warehouse });
  const category = await c.api('POST', '/categories', { name: text('قسم') });
  const item = await c.api('POST', '/items', { code: `${tag}-IT`, name: d.item, unit: 'كيلو', purchase_price: 5, reorder_level: 1000000, is_stockable: true, category_id: category.id });
  const customer = await c.api('POST', '/customers', { name: d.customer, sales_rep: d.rep });
  const supplier = await c.api('POST', '/suppliers', { name: d.supplier });
  await c.api('POST', '/stock/adjustments', { item_id: item.id, warehouse_id: warehouse.id, movement_type: 'إضافة', date: c.today, quantity: 50, weight: 500, description: text('رصيد') });
  const line = { item_id: item.id, quantity: 2, weight: 10, price: 20, discount: 0 };
  const sale = await c.api('POST', '/sales-invoices', { customer_id: customer.id, warehouse_id: warehouse.id, invoice_no: d.saleNo, date: c.today, tax_rate: 0, items: [line] });
  await c.api('POST', `/sales-invoices/${sale.id}/post`);
  const buy = await c.api('POST', '/purchase-invoices', { supplier_id: supplier.id, warehouse_id: warehouse.id, invoice_no: d.buyNo, date: c.today, tax_rate: 0, items: [line] });
  await c.api('POST', `/purchase-invoices/${buy.id}/post`);
  await c.api('POST', '/delivery-notes', {
    date: c.today, customer_id: customer.id, warehouse_id: warehouse.id, driver_name: text('سائق'), car_no: text('سيارة'), receiver_name: text('مستلم'),
    items: [{ item_id: item.id, net_weight: 7, roll_count: 1, batch_no: text('باتش'), product_description: text('وصف') }],
  });
  await c.api('POST', '/returns/sales', { customer_id: customer.id, warehouse_id: warehouse.id, date: c.today, reason: text('سبب'), items: [{ ...line, weight: 1, quantity: 1 }] });
  await c.api('POST', '/returns/purchase', { supplier_id: supplier.id, warehouse_id: warehouse.id, date: c.today, reason: text('سبب'), items: [{ ...line, weight: 1, quantity: 1 }] });
  await c.api('POST', '/finance/expenses', { date: c.today, description: text('مصروف'), category: text('تصنيف'), amount: 12 });
  await c.api('POST', '/finance/checks', { check_no: `${tag}-CHK ${extra}`, party_type: 'customer', party_id: customer.id, amount: 15, date: yesterday, due_date: yesterday, bank_name: text('بنك') });
  return d;
}

const COMPANY = ['company_name', 'company_address', 'company_activity', 'company_commercial_reg', 'company_tax_card', 'company_vat_no'];

// drives every print button; returns [{ name, html, text }]
export async function printAll(c, d) {
  const pages = [];
  const add = async (name, click) => pages.push({ name, ...await printedWindow(c, click) });
  const button = () => clickText(c.page, 'طباعة');
  const pick = async (value) => {
    const select = await c.page.$('input.erp-select');
    await select.click(); await sleep(150); await select.type(value, { delay: 10 }); await sleep(300); await c.page.keyboard.press('Enter');
    await sleep(1800);
  };

  await goto(c.page, c.base, '/sales-invoices'); await search(c.page, `${d.tag}-S`); await add('sales invoice', rowPrint(c, `${d.tag}-S`));
  await goto(c.page, c.base, '/purchase-invoices'); await search(c.page, `${d.tag}-P`); await add('purchase invoice', rowPrint(c, `${d.tag}-P`));
  await goto(c.page, c.base, '/delivery-notes'); await search(c.page, `${d.tag} زبون`);
  await add('delivery note', () => c.page.evaluate((who) => {
    const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(who));
    [...tr.querySelectorAll('button')].find(b => b.textContent.trim() === 'طباعة').click();
  }, `${d.tag} زبون`));
  await goto(c.page, c.base, '/sales-returns'); await add('sales return', rowPrint(c, `${d.tag} زبون`));
  await goto(c.page, c.base, '/purchase-returns'); await add('purchase return', rowPrint(c, `${d.tag} مورد`));
  await goto(c.page, c.base, '/reports/customer-statement'); await pick(`${d.tag} زبون`); await add('customer statement', button);
  await goto(c.page, c.base, '/reports/supplier-statement'); await pick(`${d.tag} مورد`); await add('supplier statement', button);
  await goto(c.page, c.base, '/reports/rep-statements'); await pick(`${d.tag} مندوب`); await add('rep statements', button);
  for (const [name, path] of [['expenses report', '/reports/expenses'], ['overdue checks', '/reports/overdue-checks'], ['reorder order', '/reorder-level'], ['warehouse items', '/warehouse-items']]) {
    await goto(c.page, c.base, path); await sleep(500); await add(name, button);
  }
  return pages;
}

export const escapeRecipes = [
  {
    name: 'طباعة نص يحتوي على أكواد يظهر كنص',
    run: async (c) => {
      const tag = `XS${Date.now() % 1000000}`;
      const d = await seedPrintData(c, tag, HOSTILE);
      const before = await c.api('GET', '/settings');
      await c.api('PUT', '/settings', Object.fromEntries(COMPANY.map(k => [k, `${tag} ${HOSTILE}`])));
      try {
        const pages = await printAll(c, d);
        const problems = [];
        for (const p of pages) {
          const made = p.html.match(/<(img|script|iframe|svg|object|embed)\b/i);
          if (made) problems.push(`${p.name}: typed text became a <${made[1]}> element`);
          if (!p.text.includes('<img src=x')) problems.push(`${p.name}: the typed text is not shown as it was typed`);
          if (/&lt;|<\/?(tr|td|div|span|table|strong)\b/.test(p.text)) problems.push(`${p.name}: page code is visible on the paper`);
          if (!/Content-Security-Policy/.test(p.html)) problems.push(`${p.name}: the page does not forbid scripts`);
        }
        if (await c.page.evaluate(() => window.__ran)) problems.push('typed text ran as code');
        if (pages.length !== 12) problems.push(`only ${pages.length} print pages were checked`);
        if (problems.length) throw new Error(problems.join('\n       '));
      } finally {
        await c.api('PUT', '/settings', Object.fromEntries(COMPANY.map(k => [k, before[k] ?? ''])));
      }
    },
  },
];
