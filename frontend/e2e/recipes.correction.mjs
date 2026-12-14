// Correcting a POSTED purchase invoice through its own screen (button «تصحيح» -> «تصحيح فاتورة مرحّلة»):
// the date and a line price change, the supplier's balance moves by the difference, and the item's cost follows
// the rule chosen on 2026-12-14: the price of its NEWEST purchase BY DATE, VAT included.

import { goto, field, save, sleep, eventually } from './lib.mjs';
import { search } from './recipes.editdelete.mjs';

// click «تصحيح» on the row of this invoice number
async function openCorrection(page, invoiceNo) {
  await search(page, invoiceNo);
  const ok = await page.evaluate((no) => {
    const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(no));
    const b = tr && [...tr.querySelectorAll('button')].find(x => x.textContent.includes('تصحيح'));
    if (b) b.click();
    return !!b;
  }, invoiceNo);
  if (!ok) throw new Error(`no «تصحيح» button on the row of ${invoiceNo}`);
  await page.waitForFunction(() => [...document.querySelectorAll('[data-enter-scope]')].some(s => s.textContent.includes('السعر الصحيح')), { timeout: 8000 });
}

// type a price into the «السعر الصحيح» box of the first line
async function newPrice(page, value) {
  const ok = await page.evaluate((v) => {
    const box = [...document.querySelectorAll('[data-enter-scope] tbody input[type="number"]')][0];
    if (!box) return false;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, String(v));
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }, value);
  if (!ok) throw new Error('the «السعر الصحيح» box is missing');
  await sleep(200);
}

export const correctionRecipes = [
  {
    name: 'تصحيح فاتورة شراء مرحّلة: التاريخ والسعر والتكلفة ورصيد المورد',
    async run(c) {
      const tag = Date.now();
      const item = await c.api('POST', '/items', { code: 'E2E-COR-' + tag, name: 'E2E صنف تصحيح ' + tag, unit: 'كيلو', purchase_price: 1, is_stockable: true });
      const supplier = await c.api('POST', '/suppliers', { name: 'E2E تصحيح مورد ' + tag });
      const year = c.today.slice(0, 4);
      const buy = async (date, price) => {
        const inv = await c.api('POST', '/purchase-invoices', { supplier_id: supplier.id, warehouse_id: c.w1.id, date, tax_rate: 0, paid: 0, items: [{ item_id: item.id, quantity: 1, weight: 10, price }] });
        await c.api('POST', `/purchase-invoices/${inv.id}/post`, {});
        return (await c.api('GET', `/purchase-invoices/${inv.id}`));
      };
      const cost = async () => Number((await c.api('GET', `/items/${item.id}`)).purchase_price);
      const balance = async () => Number((await c.api('GET', `/suppliers/${supplier.id}`)).balance);

      // the newer purchase is posted first, the older one after it: the newer price stays the cost
      const newer = await buy(`${year}-01-20`, 40);
      const older = await buy(`${year}-01-05`, 8);
      if (await cost() !== 40) throw new Error(`the cost should stay at the newer purchase's 40, it is ${await cost()}`);
      if (await balance() !== 480) throw new Error(`the supplier should owe 480, it is ${await balance()}`);

      // correct the OLDER one on screen: move it to today (now it is the newest) and its price 8 -> 9
      await goto(c.page, c.base, '/purchase-invoices');
      await openCorrection(c.page, older.invoice_no);
      await field(c.page, 'التاريخ الصحيح', c.today);
      await newPrice(c.page, 9);
      await save(c.page, c.w, 'حفظ التصحيح');
      await eventually(async () => (await cost()) === 9, `after the correction the cost should be the corrected newest price 9 (it is ${await cost()})`);
      const fixed = await c.api('GET', `/purchase-invoices/${older.id}`);
      if (String(fixed.date).slice(0, 10) !== c.today) throw new Error(`the date was not corrected: ${fixed.date}`);
      if (Number(fixed.total) !== 90) throw new Error(`the corrected total should be 90, it is ${fixed.total}`);
      if (await balance() !== 490) throw new Error(`the supplier balance should move by +10 to 490, it is ${await balance()}`);

      // correct the price of the one that is now OLDER: the cost does not move, the balance does
      await goto(c.page, c.base, '/purchase-invoices');
      await openCorrection(c.page, newer.invoice_no);
      await newPrice(c.page, 45);
      await save(c.page, c.w, 'حفظ التصحيح');
      await eventually(async () => (await balance()) === 540, `the supplier balance should be 540 after +50 on the older invoice (it is ${await balance()})`);
      if (await cost() !== 9) throw new Error(`correcting an older purchase must not change the cost (9), it is ${await cost()}`);
    },
  },
];
