// More screens: opening balances, opening inventory (first-period count),
// employees + the commissions report, supplier edit/delete and a draft purchase
// invoice edit/delete.

import { goto, clickText, field, save, settle, sleep, eventually } from './lib.mjs';
import { rowAction, search } from './recipes.editdelete.mjs';
import { setInput, wait } from './recipes.lists.mjs';

const customerBalance = async (c, id) => Number((await c.api('GET', '/customers')).find(x => x.id === id).balance);

export const more2Recipes = [
  {
    name: 'رصيد افتتاحي لعميل يظهر في رصيده ويُحذف',
    run: async (c) => {
      const cust = await c.api('POST', '/customers', { name: 'E2E زبون افتتاحي' });
      const before = await customerBalance(c, cust.id);
      await goto(c.page, c.base, '/opening-balances');
      await clickText(c.page, 'رصيد جديد');
      await field(c.page, 'العميل', 'E2E زبون افتتاحي');
      await field(c.page, 'مدين', 750);
      await save(c.page, c.w);
      await eventually(async () => (await customerBalance(c, cust.id)) - before === 750, 'the customer balance did not move by +750');
      await rowAction(c.page, 'E2E زبون افتتاحي', 'delete');
      await settle(c.page, c.w, 1200);
      await eventually(async () => (await customerBalance(c, cust.id)) === before, 'deleting the opening balance did not restore the customer balance');
    },
  },

  {
    name: 'جرد أول المدة يضبط رصيد المخزن',
    run: async (c) => {
      const code = 'E2E-OI-' + String(Date.now()).slice(-5);
      const item = await c.api('POST', '/items', { code, name: 'E2E صنف جرد افتتاحي ' + code.slice(-5), unit: 'كيلو', purchase_price: 7, is_stockable: true });
      await goto(c.page, c.base, '/opening-inventory');
      await field(c.page, 'المخزن', 'E2E مخزن 2');
      await sleep(1500);
      const set = await c.page.evaluate((code) => {
        const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(code));
        if (!tr) return false;
        const [qty, weight] = tr.querySelectorAll('input[type="number"]');
        const write = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); };
        write(qty, '12'); write(weight, '340');
        return true;
      }, code);
      if (!set) throw new Error('the new item is not listed on the opening inventory screen');
      await clickText(c.page, 'حفظ الجرد');
      await sleep(4000);
      const row = (await c.api('GET', '/stock/items-stock')).find(r => r.item_id === item.id);
      const here = row && row.warehouses.find(w => w.warehouse_id === c.w2.id);
      if (!here || Number(here.weight) !== 340 || Number(here.quantity) !== 12) throw new Error('the counted 12 / 340 kg is not the warehouse balance: ' + JSON.stringify(here));
      // counting again with other figures replaces, not adds
      await goto(c.page, c.base, '/opening-inventory');
      await field(c.page, 'المخزن', 'E2E مخزن 2');
      await sleep(1500);
      await c.page.evaluate((code) => {
        const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(code));
        const [qty, weight] = tr.querySelectorAll('input[type="number"]');
        const write = (e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); e.dispatchEvent(new Event('input', { bubbles: true })); };
        write(qty, '5'); write(weight, '100');
      }, code);
      await clickText(c.page, 'حفظ الجرد');
      await sleep(4000);
      const again = (await c.api('GET', '/stock/items-stock')).find(r => r.item_id === item.id).warehouses.find(w => w.warehouse_id === c.w2.id);
      if (Number(again.weight) !== 100 || Number(again.quantity) !== 5) throw new Error('a second count should replace the balance: ' + JSON.stringify(again));

      // stock that moves while the screen is open must survive the save: an untouched row is not sent at all,
      // and a changed one is refused
      const balance = async () => (await c.api('GET', '/stock/items-stock')).find(r => r.item_id === item.id).warehouses.find(w => w.warehouse_id === c.w2.id);
      const issue = () => c.api('POST', '/stock/adjustments', { item_id: item.id, warehouse_id: c.w2.id, movement_type: 'صرف', date: c.today, quantity: 1, weight: 10 });
      const open = async () => {
        await goto(c.page, c.base, '/opening-inventory');
        await field(c.page, 'المخزن', 'E2E مخزن 2');
        await sleep(1500);
      };
      await open();
      await issue();
      await clickText(c.page, 'حفظ الجرد');
      await sleep(3000);
      if (Number((await balance()).weight) !== 90) throw new Error('saving with nothing changed erased the issue: ' + JSON.stringify(await balance()));
      await open();
      await issue();
      await c.page.evaluate((code) => {
        const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(code));
        const weight = tr.querySelectorAll('input[type="number"]')[1];
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(weight, '200');
        weight.dispatchEvent(new Event('input', { bubbles: true }));
      }, code);
      await clickText(c.page, 'حفظ الجرد');
      await sleep(3000);
      if (Number((await balance()).weight) !== 80) throw new Error('a count typed over an old balance erased the issue: ' + JSON.stringify(await balance()));
      const shown = await c.page.evaluate((code) => [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(code)).querySelectorAll('input[type="number"]')[1].value, code);
      if (Number(shown) !== 80) throw new Error('the refused row should show the new balance 80, shows ' + shown);
    },
  },

  {
    name: 'موظف: إضافة وتعديل وحذف',
    run: async (c) => {
      await goto(c.page, c.base, '/employees');
      await clickText(c.page, 'إضافة موظف').catch(async () => { await clickText(c.page, 'جديد'); });
      await field(c.page, 'الاسم', 'E2E موظف مؤقت');
      await field(c.page, 'نسبة العمولة', 4);
      await save(c.page, c.w);
      let emp = (await c.api('GET', '/employees')).find(e => e.name === 'E2E موظف مؤقت');
      if (!emp || Number(emp.commission_rate) !== 4) throw new Error('the employee was not saved with a 4% commission');
      await rowAction(c.page, 'E2E موظف مؤقت', 'edit');
      await field(c.page, 'نسبة العمولة', 6);
      await save(c.page, c.w);
      await eventually(async () => Number((await c.api('GET', '/employees')).find(e => e.id === emp.id).commission_rate) === 6, 'the commission was not changed to 6%');
      await rowAction(c.page, 'E2E موظف مؤقت', 'delete');
      await settle(c.page, c.w, 1200);
      await eventually(async () => !(await c.api('GET', '/employees')).some(e => e.id === emp.id), 'the employee was not deleted');
    },
  },

  {
    name: 'مورد: تعديل وحذف',
    run: async (c) => {
      const sup = await c.api('POST', '/suppliers', { name: 'E2E تاجر للحذف' });
      await goto(c.page, c.base, '/suppliers');
      await search(c.page, 'E2E تاجر للحذف');
      await rowAction(c.page, 'E2E تاجر للحذف', 'edit');
      await field(c.page, 'الهاتف', '0111222');
      await save(c.page, c.w);
      if ((await c.api('GET', '/suppliers')).find(s => s.id === sup.id).phone !== '0111222') throw new Error('the phone was not saved');
      await search(c.page, 'E2E تاجر للحذف');
      await rowAction(c.page, 'E2E تاجر للحذف', 'delete');
      await settle(c.page, c.w, 1200);
      if ((await c.api('GET', '/suppliers')).some(s => s.id === sup.id)) throw new Error('the supplier was not deleted');
    },
  },

  {
    name: 'فاتورة شراء مسودة: تعديل وحذف',
    run: async (c) => {
      const no = 'E2E-PD-' + Date.now();
      const inv = await c.api('POST', '/purchase-invoices', {
        supplier_id: c.supplier.id, warehouse_id: c.w1.id, invoice_no: no, date: c.today, subtotal: 100, total: 100, paid: 0, remaining: 100,
        items: [{ item_id: c.items.a.id, quantity: 1, weight: 10, price: 10, discount: 0, total: 100 }],
      });
      await goto(c.page, c.base, '/purchase-invoices');
      await search(c.page, no);
      await rowAction(c.page, no, 'edit');
      await field(c.page, 'المدفوع', 40);
      await save(c.page, c.w);
      if (Number((await c.api('GET', '/purchase-invoices')).find(i => i.id === inv.id).paid) !== 40) throw new Error('paid was not changed to 40');
      await search(c.page, no);
      await rowAction(c.page, no, 'delete');
      await settle(c.page, c.w, 1200);
      if ((await c.api('GET', '/purchase-invoices')).some(i => i.id === inv.id)) throw new Error('the draft purchase invoice was not deleted');
    },
  },
];
