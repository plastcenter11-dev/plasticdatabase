// Many people saving at once, all for the same customer, supplier and items - the pattern that used to end in
// database deadlocks ("database error"). Every save must succeed and the stock and balances must add up exactly.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

const { sequelize, User, Stock, StockMovement, SalesInvoice, DeliveryNote, CashReceipt, Customer } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
let token, w1, w2, items, customer, supplier;
const as = () => ({ Authorization: `Bearer ${token}` });
const post = (url, body = {}) => request(app).post(url).set(as()).send(body);
const date = '2026-03-01';

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  const admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  token = jwt.sign({ id: admin.id, role: admin.role }, SECRET);
  w1 = await makeWarehouse({ name: 'W1' });
  w2 = await makeWarehouse({ name: 'W2' });
  items = [await makeItem({ name: 'أ' }), await makeItem({ name: 'ب' }), await makeItem({ name: 'ج' })];
  customer = await makeCustomer();
  supplier = await makeSupplier();
  for (const item of items) {
    await Stock.create({ item_id: item.id, warehouse_id: w1.id, quantity: 1000, weight: 10000 });
    await StockMovement.create({ item_id: item.id, warehouse_id: w1.id, movement_type: 'إضافة', quantity: 1000, weight: 10000, date });
  }
});

// each one saves a document and then posts it, with the items in a different order every time
const lines = (n, price) => [...items.slice(n % 3), ...items.slice(0, n % 3)].map(i => ({ item_id: i.id, quantity: 1, weight: 2, price }));
const KINDS = [
  async (n) => { const a = await post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: w1.id, date, paid: 10, tax_rate: 0, items: lines(n, 20) }); return [a, await post(`/api/sales-invoices/${a.body.id}/post`)]; },
  async (n) => {
    const a = await post('/api/delivery-notes', { date, customer_id: customer.id, warehouse_id: w1.id, items: lines(n, 0).map(l => ({ item_id: l.item_id, net_weight: 2, roll_count: 1 })) });
    return [a, await post(`/api/delivery-notes/${a.body.id}/deliver`, { items: items.map(i => ({ item_id: i.id, price: 20 })), payments: [{ method: 'cash', amount: 5 }] })];
  },
  async () => [await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 7, date, payment_method: 'نقدي' })],
  async (n) => { const a = await post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: w1.id, date, items: lines(n, 10) }); return [a, await post(`/api/purchase-invoices/${a.body.id}/post`)]; },
  async (n) => { const a = await post('/api/stock/transfers', { date, from_warehouse_id: w1.id, to_warehouse_id: w2.id, items: lines(n, 0).map(({ price, ...l }) => l) }); return [a, await post(`/api/stock/transfers/${a.body.id}/confirm`)]; },
  async (n) => [await post('/api/stock/adjustments', { item_id: items[n % 3].id, warehouse_id: w1.id, movement_type: 'صرف', quantity: 1, weight: 1, date })],
];

test('120 saves at the same moment: all succeed, nothing lost, nothing counted twice', async () => {
  const jobs = Array.from({ length: 120 }, (_, n) => KINDS[n % KINDS.length](n));
  const results = (await Promise.all(jobs)).flat();
  const failed = results.filter(r => r.status >= 300).map(r => `${r.status} ${r.req.path} ${r.body.error}`);
  expect(failed).toEqual([]);

  expect(await SalesInvoice.count({ where: { status: 'posted' } })).toBe(40);   // 20 invoices + 20 delivery notes
  expect(await DeliveryNote.count({ where: { status: 'delivered' } })).toBe(20);
  expect(await CashReceipt.count()).toBe(60);   // 20 typed + 20 paid on invoices + 20 paid on notes

  // every stock balance is exactly what its movements say
  const [diff] = await sequelize.query(`
    SELECT s.item_id, s.warehouse_id FROM stocks s JOIN (
      SELECT item_id, warehouse_id, SUM(CASE WHEN movement_type IN ('إضافة','تحويل داخل','فاتورة شراء') THEN weight ELSE -weight END) AS w
      FROM stock_movements GROUP BY item_id, warehouse_id) m ON m.item_id = s.item_id AND m.warehouse_id = s.warehouse_id
    WHERE ABS(s.weight - m.w) > 0.001`);
  expect(diff).toEqual([]);

  // sales 20 x 120, notes 20 x 120; money taken: 20 x 10 on invoices, 20 x 5 on notes, 20 x 7 typed
  const list = (await request(app).get('/api/customers').set(as())).body;
  expect(Number(list.find(c => c.id === customer.id).balance)).toBe(20 * 120 + 20 * 120 - 20 * 10 - 20 * 5 - 20 * 7);
  expect(Number((await Customer.findByPk(customer.id)).balance)).toBe(20 * 120 + 20 * 120 - 20 * 10 - 20 * 5 - 20 * 7);
}, 600000);

test('a save that is refused gives up its turn: the next ones still run', async () => {
  const bad = Array.from({ length: 10 }, () => post('/api/sales-invoices/999999/post'));
  const closed = post('/api/finance/cash-receipts', { amount: 5, date });   // no customer
  const good = post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 5, date, payment_method: 'نقدي' });
  const [last, ...rest] = await Promise.all([good, closed, ...bad]);
  expect(last.status).toBe(201);
  expect(rest.every(r => r.status >= 400 && r.status < 500)).toBe(true);
});
