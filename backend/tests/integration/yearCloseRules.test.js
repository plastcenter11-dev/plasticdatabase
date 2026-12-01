// What a factory needs around closing a year, found by rehearsing 2026 -> 2027: December checks are collected in
// January, the new year must be one that stays open, opening balances belong to the closed books, an unconfirmed
// transfer can be removed, a limited user still sees the checks that wait, and nothing is dated into a closed year.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

const { sequelize, User, Check, FinancialYear, OpeningBalance, SalesInvoice, WarehouseTransfer, WarehouseTransferItem, DeliveryNote, Stock, Settings } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
let admin, clerk, y1, y2, customer, supplier, item, w1, w2;
const tokenFor = (u) => jwt.sign({ id: u.id, role: u.role }, SECRET);
const call = (method, url, body, user = admin) => request(app)[method](url).set({ Authorization: `Bearer ${tokenFor(user)}` }).send(body || {});
const balance = async (url, id) => Number((await call('get', url)).body.find(p => p.id === id).balance);
const customerBalance = () => balance('/api/customers', customer.id);

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  clerk = await User.create({ username: 'clerk', password: 'x', role: 'user', permissions: { checks: ['view', 'edit'], stock: ['view', 'create', 'edit'], customers: ['view'] } });
  y1 = await FinancialYear.create({ name: '2024', start_date: '2024-01-01', end_date: '2024-12-31', is_active: true });
  y2 = await FinancialYear.create({ name: '2025', start_date: '2025-01-01', end_date: '2025-12-31', is_active: false });
  customer = await makeCustomer({ balance: 0 });
  supplier = await makeSupplier({ balance: 0 });
  item = await makeItem();
  w1 = await makeWarehouse({ name: 'W1' });
  w2 = await makeWarehouse({ name: 'W2' });
  await SalesInvoice.create({ invoice_no: 'SI-1', date: '2024-12-01', customer_id: customer.id, status: 'posted', subtotal: 1000, total: 1000, remaining: 1000 });
});

const makeCheck = async (extra = {}) => (await call('post', '/api/finance/checks', { check_no: 'C1', party_type: 'customer', party_id: customer.id, amount: 300, date: '2024-12-20', due_date: '2025-01-20', ...extra })).body;
const close = () => call('post', `/api/financial-years/${y1.id}/close`, { next_year_id: y2.id });
const put = (c, body, user) => call('put', `/api/finance/checks/${c.id}`, body, user);

describe('a check from a closed year', () => {
  test('is collected afterwards; the balance already counted it', async () => {
    const c = await makeCheck();
    await close();
    const before = await customerBalance();
    expect((await put(c, { status: 'collected' })).status).toBe(200);
    expect(await customerBalance()).toBe(before);
    // and a collection entered by mistake can be taken back
    expect((await put(c, { status: 'pending' })).status).toBe(200);
  });

  test('bounces with a date in the new year: the debt comes back then, the closed year is untouched', async () => {
    const c = await makeCheck();
    await close();
    expect(await customerBalance()).toBe(700);
    expect((await put(c, { status: 'bounced', bounced_date: '2025-01-21' })).status).toBe(200);
    expect(await customerBalance()).toBe(1000);
    const statement = (await call('get', `/api/customers/${customer.id}/statement?from=2025-01-01`)).body;
    expect(statement.map(r => [r.type, Number(r.balance)])).toEqual([['رصيد مرحّل', 700], ['شيك مرتد', 1000]]);
    // a bounce in the open year can be undone
    expect((await put(c, { status: 'collected' })).status).toBe(200);
    expect(await customerBalance()).toBe(700);
  });

  test('our own check to a supplier is marked paid', async () => {
    const c = await makeCheck({ check_no: 'S1', party_type: 'supplier', party_id: supplier.id });
    await close();
    expect((await put(c, { status: 'collected' })).status).toBe(200);
  });

  test.each([
    ['a bounce dated in the closed year', { status: 'bounced', bounced_date: '2024-12-30' }],
    ['a changed amount', { status: 'collected', amount: 1 }],
    ['a changed date', { status: 'pending', date: '2025-01-02' }],
    ['a changed party', { status: 'pending', party_id: 999 }],
    ['an amount alone', { amount: 1 }],
  ])('%s is still refused, and nothing changes', async (_name, body) => {
    const c = await makeCheck();
    await close();
    expect((await put(c, body)).status).toBe(400);
    const after = await Check.findByPk(c.id);
    expect([after.status, Number(after.amount), after.date]).toEqual(['pending', 300, '2024-12-20']);
    expect(await customerBalance()).toBe(700);
  });

  test('a bounce that happened inside the closed year cannot be taken back', async () => {
    const c = await makeCheck();
    await put(c, { status: 'bounced', bounced_date: '2024-12-28' });
    await close();
    expect((await put(c, { status: 'collected' })).status).toBe(400);
    expect((await Check.findByPk(c.id)).status).toBe('bounced');
  });

  test('cannot be deleted', async () => {
    const c = await makeCheck();
    await close();
    expect((await call('delete', `/api/finance/checks/${c.id}`)).status).toBe(400);
  });

  test('"protect records until" still locks it completely', async () => {
    const c = await makeCheck();
    await close();
    await Settings.create({ key: 'protect_until', value: '2024-12-31' });
    expect((await put(c, { status: 'collected' })).status).toBe(400);
  });

  test('stays in a limited user\'s checks list while it waits, and can be collected by them', async () => {
    const waiting = await makeCheck();
    const done = await makeCheck({ check_no: 'DONE' });
    await put(done, { status: 'collected' });
    await close();
    const list = async () => (await call('get', '/api/finance/checks', null, clerk)).body.map(c => c.check_no);
    expect(await list()).toEqual(['C1']);
    expect((await put(waiting, { status: 'bounced', bounced_date: '2025-01-21' }, clerk)).status).toBe(200);
    expect(await list()).toEqual(['C1']);   // it bounced in the open year: still on the list
  });
});

describe('closing a year', () => {
  test('the new year may not be closed, the same year, or one that the closing would lock', async () => {
    const old = await FinancialYear.create({ name: '2023', start_date: '2023-01-01', end_date: '2023-12-31' });
    const shut = await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_closed: true });
    for (const next of [y1, old, shut]) {
      const res = await call('post', `/api/financial-years/${y1.id}/close`, { next_year_id: next.id });
      expect([next.name, res.status]).toEqual([next.name, 400]);
    }
    expect((await FinancialYear.findByPk(y1.id)).is_closed).toBe(false);
    expect((await close()).status).toBe(200);
  });

  test('a year that is already closed is not closed again', async () => {
    await close();
    const y3 = await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31' });
    expect((await call('post', `/api/financial-years/${y1.id}/close`, { next_year_id: y3.id })).status).toBe(400);
    expect((await FinancialYear.findByPk(y2.id)).is_active).toBe(true);
  });
});

describe('opening balances after a close', () => {
  const add = (extra) => call('post', '/api/opening-balances', { party_type: 'customer', party_id: customer.id, debit: 50, credit: 0, financial_year_id: y2.id, ...extra });

  test('before any close they are free to add and remove', async () => {
    const made = await add({ financial_year_id: y1.id });
    expect(made.status).toBe(201);
    expect((await call('delete', `/api/opening-balances/${made.body.id}`)).status).toBe(200);
  });

  test('not for a customer with records in the closed year, whichever year is chosen', async () => {
    await close();
    expect((await add({ financial_year_id: y1.id })).status).toBe(400);
    expect((await add({})).status).toBe(400);
    expect(await OpeningBalance.count()).toBe(0);
    expect(await customerBalance()).toBe(1000);
  });

  test('the ones entered before the close cannot be removed', async () => {
    const fresh = await makeCustomer({ name: 'قديم' });
    const made = await add({ party_id: fresh.id, financial_year_id: y1.id });
    await close();
    expect((await call('delete', `/api/opening-balances/${made.body.id}`)).status).toBe(400);
    expect((await add({ party_id: fresh.id })).status).toBe(400);   // already part of the closed books
    expect(await OpeningBalance.count()).toBe(1);
  });

  test('a customer or supplier who is new since then can be given one, and it can be removed', async () => {
    await close();
    const fresh = await makeCustomer({ name: 'جديد' });
    const supp = await makeSupplier({ name: 'مورد جديد' });
    const made = await add({ party_id: fresh.id });
    expect(made.status).toBe(201);
    expect((await add({ party_type: 'supplier', party_id: supp.id })).status).toBe(201);
    expect((await call('delete', `/api/opening-balances/${made.body.id}`)).status).toBe(200);
    expect((await add({ party_id: fresh.id, financial_year_id: y1.id })).status).toBe(400);
  });
});

describe('unconfirmed transfers', () => {
  const make = async (date = '2024-12-30') => (await call('post', '/api/stock/transfers', { date, from_warehouse_id: w1.id, to_warehouse_id: w2.id, items: [{ item_id: item.id, quantity: 1, weight: 10 }] })).body;

  test('can be removed, also one left from a closed year, and no stock moves', async () => {
    const t = await make();
    await close();
    expect((await call('delete', `/api/stock/transfers/${t.id}`)).status).toBe(200);
    expect(await WarehouseTransfer.count()).toBe(0);
    expect(await WarehouseTransferItem.count()).toBe(0);
    expect(await Stock.count()).toBe(0);
  });

  test('a confirmed transfer cannot be removed', async () => {
    await Stock.create({ item_id: item.id, warehouse_id: w1.id, quantity: 10, weight: 100 });
    const t = await make();
    await call('post', `/api/stock/transfers/${t.id}/confirm`);
    expect((await call('delete', `/api/stock/transfers/${t.id}`)).status).toBe(400);
    expect(await WarehouseTransfer.count()).toBe(1);
  });

  test('removing needs the delete permission', async () => {
    const t = await make();
    expect((await call('delete', `/api/stock/transfers/${t.id}`, null, clerk)).status).toBe(403);
  });
});

describe('delivery notes and a closed year', () => {
  const body = (date) => ({ date, customer_id: customer.id, warehouse_id: w1.id, items: [{ item_id: item.id, net_weight: 5, roll_count: 1 }] });

  test('none can be created in it', async () => {
    await close();
    expect((await call('post', '/api/delivery-notes', body('2024-12-30'))).status).toBe(400);
    expect(await DeliveryNote.count()).toBe(0);
    expect((await call('post', '/api/delivery-notes', body('2025-01-02'))).status).toBe(201);
  });

  test('one left pending is moved to the new year (or removed), not edited where it is, and never moved back', async () => {
    const left = (await call('post', '/api/delivery-notes', body('2024-12-30'))).body;
    const other = (await call('post', '/api/delivery-notes', body('2024-12-30'))).body;
    await close();
    expect((await call('put', `/api/delivery-notes/${left.id}`, { driver_name: 'س' })).status).toBe(400);
    expect((await call('put', `/api/delivery-notes/${left.id}`, { date: '2025-01-02' })).status).toBe(200);
    expect((await call('put', `/api/delivery-notes/${left.id}`, { date: '2024-12-30' })).status).toBe(400);
    expect((await call('delete', `/api/delivery-notes/${other.id}`)).status).toBe(200);
  });
});
