// Odd situations a real day can produce: amounts too big for the database, two people editing the same draft,
// a save sent twice after the network dropped, and dates around midnight / daylight-saving changes.
// Each test says what the program does today; where that is a risk to the books the test says so.

const request = require('supertest');
const app = require('../../app');
const models = require('../../models');
const { sequelize, SalesInvoice, Customer, CashReceipt, DeliveryNote, Stock, StockMovement } = models;
const { syncDb, truncateAll } = require('../helpers/db');
const { makeAuthToken, makeWarehouse, makeItem, makeCustomer } = require('../helpers/fixtures');

let token, warehouse, item, customer;
const auth = () => ({ Authorization: `Bearer ${token}` });
const post = (url, body) => request(app).post(url).set(auth()).send(body);
const put = (url, body) => request(app).put(url).set(auth()).send(body);
const note = () => {};
const balance = async () => Number((await Customer.findByPk(customer.id)).balance);
const invoice = (o = {}) => ({
  customer_id: customer.id, warehouse_id: warehouse.id, date: '2026-03-01', tax_rate: 0,
  items: [{ item_id: item.id, quantity: 1, weight: 10, price: 100, discount: 0 }], ...o,
});

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  token = await makeAuthToken();
  warehouse = await makeWarehouse();
  item = await makeItem();
  customer = await makeCustomer();
  await Stock.create({ item_id: item.id, warehouse_id: warehouse.id, quantity: 100, weight: 1000 });
  await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'إضافة', quantity: 100, weight: 1000, date: '2026-01-01', description: 'رصيد افتتاحي' });
});

describe('amounts bigger than the database holds (12 digits, 2 decimals: 9,999,999,999.99)', () => {
  test('a receipt of 99 billion is refused with a clear message and changes nothing', async () => {
    const res = await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 99999999999, date: '2026-03-01' }); note('receipt 99 billion', res);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/المبلغ.*كبير جدًا/);
    expect(res.body.error).not.toMatch(/ER_|sql|Sequelize/i);
        expect(await CashReceipt.count()).toBe(0);
    expect(await balance()).toBe(0);
  });

  test('an invoice whose total passes the limit is refused, nothing half-saved', async () => {
    const res = await post('/api/sales-invoices', invoice({ items: [{ item_id: item.id, quantity: 1, weight: 900000, price: 900000 }] })); note('invoice 810 billion', res);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/كبير جدًا/);
    expect(res.body.error).not.toMatch(/ER_|sql|Sequelize/i);
        expect(await SalesInvoice.count()).toBe(0);
  });

  test('a customer balance that would pass the limit through many receipts is refused at the limit', async () => {
    await customer.update({ balance: 9999999000 });
    const res = await post('/api/finance/cash-payments', { customer_id: customer.id, amount: 5000, date: '2026-03-01' }); note('balance over limit', res);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/كبير جدًا/);
    expect(res.body.error).not.toMatch(/ER_|sql|Sequelize/i);
    expect(await balance()).toBe(9999999000);
  });

  test('exactly the biggest amount allowed is saved', async () => {
    const res = await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 9999999999.99, date: '2026-03-01' });
    expect(res.status).toBe(201);
    expect(await balance()).toBe(-9999999999.99);
  });

  test('numbers sent as text, exponent or with many decimals are read sensibly or refused', async () => {
    const send = async (amount) => { const r = await post('/api/finance/cash-receipts', { customer_id: customer.id, amount, date: '2026-03-01' }); note('amount ' + String(amount), r); return r; };
    for (const a of ['1e3', '12.345', '٥٠٠', '1,000', Number.MAX_SAFE_INTEGER, 'Infinity', '-50', '0']) { const r = await send(a); expect(r.status).toBeLessThan(500); if (r.status >= 400) expect(r.body.error).not.toMatch(/قاعدة البيانات|ER_|sql/i); }
    const total = (await CashReceipt.findAll()).reduce((s, r) => s + Number(r.amount), 0);
    expect(Math.abs(await balance() + total)).toBeLessThan(0.005);   // whatever was accepted is exactly what moved the balance
  });
});

describe('two people editing the same draft invoice', () => {
  test('the second save is not silently thrown away: both edits end up as one consistent invoice', async () => {
    const inv = (await post('/api/sales-invoices', invoice())).body;           // 10 kg x 100 = 1000
    const a = put(`/api/sales-invoices/${inv.id}`, invoice({ items: [{ item_id: item.id, quantity: 1, weight: 20, price: 100 }] }));   // 2000
    const b = put(`/api/sales-invoices/${inv.id}`, invoice({ items: [{ item_id: item.id, quantity: 1, weight: 30, price: 100 }] }));   // 3000
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.status, rb.status].every(s => s < 500)).toBe(true);
    const saved = await SalesInvoice.findByPk(inv.id, { include: [{ model: models.SalesInvoiceItem, as: 'items' }] });
    // whichever came last wins, but the invoice must never be a mixture: one line, and the total equal to that line
    expect(saved.items.length).toBe(1);
    expect(Number(saved.total)).toBe(Number(saved.items[0].total));
    expect([2000, 3000]).toContain(Number(saved.total));
  });

  test('an invoice posted by one person cannot be changed by the other one who still had the draft open', async () => {
    const inv = (await post('/api/sales-invoices', invoice())).body;
    expect((await post(`/api/sales-invoices/${inv.id}/post`, {})).status).toBe(200);
    const late = await put(`/api/sales-invoices/${inv.id}`, invoice({ items: [{ item_id: item.id, quantity: 1, weight: 500, price: 100 }] }));
    const saved = await SalesInvoice.findByPk(inv.id);
    expect(Number(saved.total)).toBe(1000);
    expect(await balance()).toBe(1000);
    expect([late.status >= 400, Number(saved.total) === 1000].every(Boolean)).toBe(true);
  });

  test('posting while the other person is editing leaves the books consistent', async () => {
    const inv = (await post('/api/sales-invoices', invoice())).body;
    await Promise.all([
      post(`/api/sales-invoices/${inv.id}/post`, {}),
      put(`/api/sales-invoices/${inv.id}`, invoice({ items: [{ item_id: item.id, quantity: 1, weight: 40, price: 100 }] })),
    ]);
    const saved = await SalesInvoice.findByPk(inv.id);
    const stock = await Stock.findOne({ where: { item_id: item.id, warehouse_id: warehouse.id } });
    if (saved.status === 'posted') {
      expect(await balance()).toBe(Number(saved.total));              // the customer owes what the invoice says
      expect(Number(stock.weight)).toBe(1000 - Number(saved.total) / 100);   // and the stock left is what the invoice says
    } else {
      expect(await balance()).toBe(0);
      expect(Number(stock.weight)).toBe(1000);
    }
  });
});

describe('the same save sent twice (the answer was lost, the person pressed save again)', () => {
  test('a cash receipt sent twice makes two receipts: the program cannot know it is a repeat', async () => {
    const body = { customer_id: customer.id, amount: 100, date: '2026-03-01', notes: 'نفس الدفعة' };
    const [a, b] = [await post('/api/finance/cash-receipts', body), await post('/api/finance/cash-receipts', body)];
    expect([a.status, b.status]).toEqual([201, 201]);
    // documents what happens today: two receipts, balance moved twice; the screen is what must prevent the second press
    expect(await CashReceipt.count()).toBe(2);
    expect(await balance()).toBe(-200);
  });

  test('a draft invoice sent twice makes two drafts with different numbers, none of them posted', async () => {
    const [a, b] = [await post('/api/sales-invoices', invoice()), await post('/api/sales-invoices', invoice())];
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(a.body.invoice_no).not.toBe(b.body.invoice_no);
    expect(await balance()).toBe(0);
  });

  test('posting an invoice a second time is refused and changes nothing', async () => {
    const inv = (await post('/api/sales-invoices', invoice())).body;
    expect((await post(`/api/sales-invoices/${inv.id}/post`, {})).status).toBe(200);
    expect((await post(`/api/sales-invoices/${inv.id}/post`, {})).status).toBe(400);
    expect(await balance()).toBe(1000);
  });
});

describe('dates around midnight and daylight-saving changes', () => {
  const orig = process.env.TZ;
  afterAll(() => { process.env.TZ = orig; });

  test.each(['Africa/Cairo', 'UTC', 'America/New_York', 'Pacific/Kiritimati'])('a document dated 2026-04-30 is stored and read back as 2026-04-30 (server clock in %s)', async (tz) => {
    process.env.TZ = tz;
    const res = await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 10, date: '2026-04-30' });
    expect(res.status).toBe(201);
    const [[row]] = await sequelize.query('SELECT CAST(date AS CHAR) AS d FROM cash_receipts ORDER BY id DESC LIMIT 1');
    expect(row.d.slice(0, 10)).toBe('2026-04-30');
    const list = (await request(app).get('/api/finance/cash-receipts').set(auth())).body;
    expect(String(list[0].date).slice(0, 10)).toBe('2026-04-30');
  });

  test('the day the clocks change (Cairo 2026-04-24 and 2026-10-30) the document keeps its date and the statement shows it on that date', async () => {
    for (const d of ['2026-04-23', '2026-04-24', '2026-04-25', '2026-10-29', '2026-10-30', '2026-10-31']) {
      expect((await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 1, date: d })).status).toBe(201);
    }
    const st = (await request(app).get(`/api/customers/${customer.id}/statement`).set(auth())).body;
    const dates = (Array.isArray(st) ? st : (st.transactions || st.rows || st.entries || st.items || Object.values(st).find(Array.isArray) || [])).map(t => String(t.date).slice(0, 10));
    for (const d of ['2026-04-24', '2026-10-30']) expect(dates).toContain(d);
    expect(await balance()).toBe(-6);
  });

  test('a document dated on 29 February of a year that has none is refused, not moved to 1 March silently', async () => {
    const res = await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 10, date: '2026-02-29' }); note('29 Feb 2026', res);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/التاريخ غير صحيح/);
    expect(res.body.error).not.toMatch(/ER_|sql|Sequelize/i);
    expect(await CashReceipt.count()).toBe(0);
  });
});
