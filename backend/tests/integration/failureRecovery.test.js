// Transactions and failure recovery: every operation that moves money or stock is made to fail at EVERY one of its
// database writes, one after another. After each failure the database must be exactly as before (all or nothing);
// when no failure is injected the operation must succeed. Then the database connection is really cut in the middle
// of a posting.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

const { sequelize, User, Stock, StockMovement, FinancialYear } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
let token, w1, w2, A, OUT, spare, emptyWh, customer, supplier;
const as = () => ({ Authorization: `Bearer ${token}` });
const post = (url, body = {}) => request(app).post(url).set(as()).send(body);
const put = (url, body = {}) => request(app).put(url).set(as()).send(body);
const del = (url) => request(app).delete(url).set(as());
const ok = async (p) => { const r = await p; if (r.status >= 300) throw new Error(`setup failed ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

// ---------- the fault: make the Nth write statement fail ----------
const WRITE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;
const realQuery = sequelize.query;
let fault = null;   // { at, seen, hit, onHit }
sequelize.query = async function patched(sql, options) {
  const text = typeof sql === 'string' ? sql : sql?.query || '';
  if (fault && WRITE.test(text) && !/audit_logs/i.test(text)) {
    fault.seen += 1;
    if (fault.seen === fault.at) {
      fault.hit = text.replace(/\s+/g, ' ').slice(0, 60);
      if (fault.onHit) await fault.onHit(options);
      else throw new Error('injected failure');
    }
  }
  return realQuery.call(this, sql, options);
};

const TABLES = ['customers', 'suppliers', 'items', 'warehouses', 'stocks', 'stock_movements', 'counters', 'sales_invoices', 'sales_invoice_items', 'purchase_invoices', 'purchase_invoice_items',
  'delivery_notes', 'delivery_note_items', 'sales_returns', 'sales_return_items', 'purchase_returns', 'purchase_return_items', 'cash_receipts', 'cash_payments', 'checks', 'expenses', 'other_incomes',
  'warehouse_transfers', 'warehouse_transfer_items', 'item_assemblies', 'item_assembly_components', 'financial_years'];
const snapshot = async () => {
  const out = {};
  for (const tb of TABLES) out[tb] = (await realQuery.call(sequelize, `SELECT * FROM ${tb} ORDER BY id`))[0];
  return JSON.parse(JSON.stringify(out));
};
const differences = (a, b) => TABLES.filter(tb => JSON.stringify(a[tb]) !== JSON.stringify(b[tb]));

// Run `act` failing at write 1, 2, 3, ... until it gets through. Returns how many writes were tried and which
// failures left something changed behind.
async function failEveryWrite(act) {
  const broken = [];
  for (let at = 1; at <= 80; at++) {
    const before = await snapshot();
    fault = { at, seen: 0, hit: null };
    const res = await act();
    const { hit } = fault;
    fault = null;
    if (!hit) {                                   // got through: the operation has fewer writes than `at`
      expect([res.status < 300, res.body?.error || '']).toEqual([true, '']);
      expect(differences(before, await snapshot()).length).toBeGreaterThan(0);
      return { writes: at - 1, broken };
    }
    const changed = differences(before, await snapshot());
    if (res.status < 400 || changed.length) broken.push({ at, statement: hit, status: res.status, changed });
    if (changed.length) return { writes: at, broken };   // the data is no longer the starting point
  }
  throw new Error('more than 80 writes');
}

beforeAll(async () => { await syncDb(); });
afterAll(async () => { sequelize.query = realQuery; await sequelize.close(); });
beforeEach(async () => {
  fault = null;
  await truncateAll();
  const admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  token = jwt.sign({ id: admin.id, role: admin.role }, SECRET);
  w1 = await makeWarehouse({ name: 'W1' });
  w2 = await makeWarehouse({ name: 'W2' });
  emptyWh = await makeWarehouse({ name: 'W3' });
  A = await makeItem({ name: 'خامة' });
  OUT = await makeItem({ name: 'منتج' });
  spare = await makeItem({ name: 'صنف زائد' });
  customer = await makeCustomer();
  supplier = await makeSupplier();
  await Stock.create({ item_id: A.id, warehouse_id: w1.id, quantity: 100, weight: 1000 });
  await Stock.create({ item_id: spare.id, warehouse_id: emptyWh.id, quantity: 0, weight: 0 });
  await StockMovement.create({ item_id: A.id, warehouse_id: w1.id, movement_type: 'إضافة', quantity: 100, weight: 1000, date: '2026-01-01' });
});

const lines = (weight = 100, price = 20) => [{ item_id: A.id, quantity: 2, weight, price }];
const draftSale = () => ok(post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: w1.id, date: '2026-03-01', paid: 100, items: lines() }));
const postedSale = async () => { const s = await draftSale(); await ok(post(`/api/sales-invoices/${s.id}/post`)); return s; };
const draftPurchase = () => ok(post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: w1.id, date: '2026-03-01', paid: 50, items: lines(100, 10) }));
const note = () => ok(post('/api/delivery-notes', { date: '2026-03-02', customer_id: customer.id, warehouse_id: w1.id, items: [{ item_id: A.id, net_weight: 100, roll_count: 2 }] }));
const assembly = (outKg = 90) => ({ date: '2026-03-04', assembled_item_id: OUT.id, assembled_qty: 1, assembled_weight: outKg, warehouse_id: w1.id, output_warehouse_id: w2.id, components: [{ item_id: A.id, quantity: 1, weight: 100, warehouse_id: w1.id }] });
const transfer = () => ({ date: '2026-03-05', from_warehouse_id: w1.id, to_warehouse_id: w2.id, items: [{ item_id: A.id, quantity: 1, weight: 40 }] });
const adjust = () => ({ item_id: A.id, warehouse_id: w1.id, movement_type: 'صرف', quantity: 1, weight: 25, date: '2026-03-06' });

// name -> prepares the starting data and returns the operation to be broken
const OPERATIONS = {
  'new sales invoice': async () => () => post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: w1.id, date: '2026-03-01', items: lines() }),
  'edit draft sales invoice': async () => { const s = await draftSale(); return () => put(`/api/sales-invoices/${s.id}`, { items: lines(50, 30) }); },
  'post sales invoice with payment': async () => { const s = await draftSale(); return () => post(`/api/sales-invoices/${s.id}/post`); },
  'new purchase invoice': async () => () => post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: w1.id, date: '2026-03-01', items: lines() }),
  'post purchase invoice with payment': async () => { const p = await draftPurchase(); return () => post(`/api/purchase-invoices/${p.id}/post`); },
  'new delivery note': async () => () => post('/api/delivery-notes', { date: '2026-03-02', customer_id: customer.id, warehouse_id: w1.id, items: [{ item_id: A.id, net_weight: 10, roll_count: 1 }] }),
  'edit delivery note': async () => { const n = await note(); return () => put(`/api/delivery-notes/${n.id}`, { items: [{ item_id: A.id, net_weight: 30, roll_count: 1 }] }); },
  'post delivery note with cash and check': async () => { const n = await note(); return () => post(`/api/delivery-notes/${n.id}/deliver`, { items: [{ item_id: A.id, price: 20, tax_rate: 14 }], payments: [{ method: 'cash', amount: 100 }, { method: 'check', amount: 200, check_no: 'C1', due_date: '2026-04-01' }] }); },
  'correct posted invoice (date and price)': async () => { const s = await postedSale(); const l = await models.SalesInvoiceItem.findOne({ where: { invoice_id: s.id } }); return () => post(`/api/sales-invoices/${s.id}/correct`, { date: '2026-03-09', items: [{ id: l.id, price: 33 }] }); },
  'sales return': async () => { const s = await postedSale(); return () => post('/api/returns/sales', { customer_id: customer.id, invoice_id: s.id, warehouse_id: w1.id, date: '2026-03-07', items: [{ item_id: A.id, quantity: 1, weight: 10, price: 20 }] }); },
  'delete sales return': async () => { const s = await postedSale(); const r = await ok(post('/api/returns/sales', { customer_id: customer.id, invoice_id: s.id, warehouse_id: w1.id, date: '2026-03-07', items: [{ item_id: A.id, quantity: 1, weight: 10, price: 20 }] })); return () => del(`/api/returns/sales/${r.id}`); },
  'purchase return': async () => () => post('/api/returns/purchase', { supplier_id: supplier.id, warehouse_id: w1.id, date: '2026-03-07', items: [{ item_id: A.id, quantity: 1, weight: 10, price: 10 }] }),
  'delete purchase return': async () => { const r = await ok(post('/api/returns/purchase', { supplier_id: supplier.id, warehouse_id: w1.id, date: '2026-03-07', items: [{ item_id: A.id, quantity: 1, weight: 10, price: 10 }] })); return () => del(`/api/returns/purchase/${r.id}`); },
  'cash receipt': async () => () => post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 75, date: '2026-03-03', payment_method: 'نقدي' }),
  'delete the receipt of a paid invoice': async () => { await postedSale(); const r = await models.CashReceipt.findOne(); return () => del(`/api/finance/cash-receipts/${r.id}`); },
  'cash payment': async () => () => post('/api/finance/cash-payments', { supplier_id: supplier.id, amount: 60, date: '2026-03-03', payment_method: 'نقدي' }),
  'new check': async () => () => post('/api/finance/checks', { check_no: 'K1', party_type: 'customer', party_id: customer.id, amount: 90, date: '2026-03-03', due_date: '2026-04-03' }),
  'bounce a check': async () => { const c = await ok(post('/api/finance/checks', { check_no: 'K2', party_type: 'customer', party_id: customer.id, amount: 90, date: '2026-03-03', due_date: '2026-04-03' })); return () => put(`/api/finance/checks/${c.id}`, { status: 'bounced', bounced_date: '2026-03-10' }); },
  'stock issue': async () => () => post('/api/stock/adjustments', adjust()),
  'delete a stock issue': async () => { const m = await ok(post('/api/stock/adjustments', adjust())); return () => del(`/api/stock/adjustments/${m.id}`); },
  'new transfer': async () => () => post('/api/stock/transfers', transfer()),
  'confirm transfer': async () => { const t = await ok(post('/api/stock/transfers', transfer())); return () => post(`/api/stock/transfers/${t.id}/confirm`); },
  'new assembly': async () => () => post('/api/stock/assemblies', assembly()),
  'edit assembly': async () => { const a = await ok(post('/api/stock/assemblies', assembly())); return () => put(`/api/stock/assemblies/${a.id}`, assembly(80)); },
  'delete assembly': async () => { const a = await ok(post('/api/stock/assemblies', assembly())); return () => del(`/api/stock/assemblies/${a.id}`); },
  'delete unused item': async () => () => del(`/api/items/${spare.id}`),
  'delete unused warehouse': async () => () => del(`/api/warehouses/${emptyWh.id}`),
  'close a financial year': async () => { const y1 = await FinancialYear.create({ name: '2025', start_date: '2025-01-01', end_date: '2025-12-31', is_active: true }); const y2 = await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_active: false }); return () => post(`/api/financial-years/${y1.id}/close`, { next_year_id: y2.id }); },
  'activate a financial year': async () => { await FinancialYear.create({ name: '2025', start_date: '2025-01-01', end_date: '2025-12-31', is_active: true }); const y2 = await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_active: false }); return () => post(`/api/financial-years/${y2.id}/activate`); },
};

describe('all or nothing: a failure at any write leaves the data untouched', () => {
  test.each(Object.keys(OPERATIONS))('%s', async (name) => {
    const act = await OPERATIONS[name]();
    const result = await failEveryWrite(act);
    process.stdout.write(`ATOMIC ${JSON.stringify({ name, writes: result.writes, broken: result.broken })}\n`);
    expect(result.broken).toEqual([]);
  });
});

describe('the database connection is cut in the middle of an operation', () => {
  const kill = async (threadId) => {
    const c = await mysql.createConnection({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASS });
    await c.query(`KILL ${Number(threadId)}`);
    await c.end();
  };

  test.each(['post sales invoice with payment', 'post delivery note with cash and check', 'confirm transfer', 'new assembly'])('%s: nothing is half saved, and the next attempt works', async (name) => {
    const act = await OPERATIONS[name]();
    const before = await snapshot();
    let killed = false;
    fault = { at: 3, seen: 0, hit: null, onHit: async (options) => { await kill(options.transaction.connection.threadId); killed = true; } };
    const res = await act();
    fault = null;
    expect(killed).toBe(true);
    expect(res.status).toBe(503);
    expect(res.body.error).toContain('قاعدة البيانات غير متاحة');
    expect(String(res.body.error)).not.toMatch(/SELECT|INSERT|UPDATE|ECONN|connect/i);   // no database internals shown
    expect(differences(before, await snapshot())).toEqual([]);
    const again = await act();
    expect([again.status < 300, again.body?.error || '']).toEqual([true, '']);
  });
});

describe('the database cannot be reached', () => {
  const refused = () => Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), { name: 'SequelizeConnectionRefusedError' });
  afterEach(() => jest.restoreAllMocks());

  test('while checking the sign-in: "unavailable", never "sign in again"', async () => {
    jest.spyOn(User, 'findByPk').mockRejectedValueOnce(refused());
    const res = await request(app).get('/api/customers').set(as());
    expect([res.status, res.body.error]).toEqual([503, expect.stringContaining('قاعدة البيانات غير متاحة')]);
    expect((await request(app).get('/api/customers').set(as())).status).toBe(200);
  });

  test('a bad token is still refused as a bad token', async () => {
    const res = await request(app).get('/api/customers').set({ Authorization: 'Bearer nonsense' });
    expect(res.status).toBe(401);
  });

  test.each([
    ['/api/sales-invoices', {}], ['/api/finance/cash-receipts', { customer_id: 1, amount: 5 }], ['/api/stock/adjustments', {}],
  ])('%s when not even a transaction can be opened: answered, not left waiting', async (url, body) => {
    jest.spyOn(sequelize, 'transaction').mockRejectedValueOnce(refused());
    const res = await post(url, body).timeout(5000);
    expect([res.status, res.body.error]).toEqual([503, expect.stringContaining('قاعدة البيانات غير متاحة')]);
  });
});
