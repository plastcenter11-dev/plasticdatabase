// An edit of a record somebody else changed after the form was opened is refused (middleware/staleGuard.js).

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const models = require('../../models');
const { TARGETS, STALE_MESSAGE } = require('../../middleware/staleGuard');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

const { sequelize, User, Customer } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
jest.setTimeout(120000);
let token, w1, item, customer, supplier;
const as = () => ({ Authorization: `Bearer ${token}` });
const get = (url) => request(app).get(url).set(as());
const post = (url, body = {}) => request(app).post(url).set(as()).send(body);
const put = (url, body, version) => { const r = request(app).put(url).set(as()); if (version !== undefined) r.set('X-Record-Version', version); return r.send(body); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const fresh = async (url) => (await get(url)).body.updatedAt;    // updatedAt is whole seconds: edits a second apart differ

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  const admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  token = jwt.sign({ id: admin.id, role: admin.role }, SECRET);
  w1 = await makeWarehouse({ name: 'W1' });
  item = await makeItem({ name: 'صنف' });
  customer = await makeCustomer({ name: 'عميل', phone: '0100' });
  supplier = await makeSupplier({ name: 'مورد' });
});

test('every guarded path points at a real model with an updated time', () => {
  for (const [re, name] of TARGETS) {
    expect(models[name]).toBeTruthy();
    expect(models[name]._timestampAttributes.updatedAt).toBeTruthy();
    expect(re.test('/x/1') || re.source.includes('\\d+')).toBe(true);
  }
});

describe('customers', () => {
  test('the second, older form is refused; opening it again works', async () => {
    const v1 = await fresh(`/api/customers/${customer.id}`);
    expect(v1).toBeTruthy();
    await sleep(1100);
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '0222' }, v1)).status).toBe(200);   // first person
    const refused = await put(`/api/customers/${customer.id}`, { name: 'اسم جديد', phone: '0100' }, v1);          // second person, older form
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('STALE_RECORD');
    expect(refused.body.error).toBe(STALE_MESSAGE);
    const now = (await get(`/api/customers/${customer.id}`)).body;
    expect(now.phone).toBe('0222');                      // the first person's change is still there
    expect(now.name).toBe('عميل');                       // and nothing of the refused save
    const v2 = now.updatedAt;
    expect(v2).not.toBe(v1);
    expect((await put(`/api/customers/${customer.id}`, { name: 'اسم جديد', phone: '0222' }, v2)).status).toBe(200);
  });

  test('without the header, or with an unreadable one, nothing is checked (scripts and older screens keep working)', async () => {
    const v1 = await fresh(`/api/customers/${customer.id}`);
    await sleep(1100);
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '1' })).status).toBe(200);
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '2' }, v1)).status).toBe(409);
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '3' }, 'not a date')).status).toBe(200);
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '4' }, '')).status).toBe(200);
  });

  test('a balance moving (a receipt, an invoice) is not "somebody changed it"', async () => {
    const v1 = await fresh(`/api/customers/${customer.id}`);
    await sleep(1100);
    expect((await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 100, date: '2026-03-01', payment_method: 'نقدي' })).status).toBe(201);
    expect(Number((await Customer.findByPk(customer.id)).balance)).toBe(-100);
    expect((await fresh(`/api/customers/${customer.id}`))).toBe(v1);                                               // updated_at untouched
    expect((await put(`/api/customers/${customer.id}`, { name: 'عميل', phone: '0333' }, v1)).status).toBe(200);
  });

  test('a record that does not exist is "not found", not "changed"; an unsigned request is never told anything', async () => {
    expect((await put('/api/customers/99999', { name: 'x' }, '2026-01-01T00:00:00.000Z')).status).toBe(404);
    const unsigned = await request(app).put(`/api/customers/${customer.id}`).set('X-Record-Version', '2020-01-01T00:00:00.000Z').send({ name: 'x' });
    expect(unsigned.status).toBe(401);
  });
});

describe('other records', () => {
  test('suppliers, warehouses and items', async () => {
    const cases = [
      [`/api/suppliers/${supplier.id}`, { name: 'مورد', phone: '1' }, { name: 'مورد 2', phone: '2' }],
      [`/api/warehouses/${w1.id}`, { name: 'W1', location: 'a' }, { name: 'W1 معدل', location: 'b' }],
      [`/api/items/${item.id}`, { name: 'صنف أول', code: item.code, unit: 'كجم' }, { name: 'صنف معدل', code: item.code, unit: 'كجم' }],
    ];
    const old = {};
    for (const [url] of cases) old[url] = await fresh(url);
    await sleep(1100);
    for (const [url, first, second] of cases) {
      expect([url, (await put(url, first, old[url])).status]).toEqual([url, 200]);
      expect([url, (await put(url, second, old[url])).status]).toEqual([url, 409]);
      expect([url, (await put(url, second, await fresh(url))).status]).toEqual([url, 200]);
    }
  });

  test('a draft sales invoice: posted by somebody else meanwhile, and edited twice', async () => {
    const created = await post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: w1.id, date: '2026-03-05', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 10, price: 15 }] });
    expect(created.status).toBe(201);
    const url = `/api/sales-invoices/${created.body.id}`;
    const v1 = await fresh(url);
    await sleep(1100);
    expect((await put(url, { paid: 10 }, v1)).status).toBe(200);                       // first person
    expect((await put(url, { paid: 20 }, v1)).status).toBe(409);                       // second person, older form
    expect(Number((await get(url)).body.paid)).toBe(10);
    expect((await put(url, { paid: 20 }, await fresh(url))).status).toBe(200);
  });

  test('a purchase invoice draft', async () => {
    const created = await post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: w1.id, date: '2026-03-05', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 10, price: 15 }] });
    expect(created.status).toBe(201);
    const url = `/api/purchase-invoices/${created.body.id}`;
    const v1 = await fresh(url);
    await sleep(1100);
    expect((await put(url, { paid: 10 }, v1)).status).toBe(200);
    expect((await put(url, { paid: 20 }, v1)).status).toBe(409);
  });
});
