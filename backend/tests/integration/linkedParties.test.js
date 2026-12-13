// A party that is both a customer and a supplier: one record in each list, linked, and one combined statement
// with the net balance between us. The separate statements and balances must not change.
const request = require('supertest');
const app = require('../../app');
const models = require('../../models');
const { sequelize, Customer, Supplier, Stock, FinancialYear } = models;
const { syncDb, truncateAll } = require('../helpers/db');
const { makeAuthToken, makeWarehouse, makeItem } = require('../helpers/fixtures');

let token, warehouse, item;
const auth = () => ({ Authorization: `Bearer ${token}` });
const get = (url) => request(app).get(url).set(auth());
const post = (url, body = {}) => request(app).post(url).set(auth()).send(body);
const put = (url, body) => request(app).put(url).set(auth()).send(body);

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  token = await makeAuthToken();
  warehouse = await makeWarehouse();
  item = await makeItem();
});

describe('linking', () => {
  test('a customer can be made a supplier too: same name, linked, shown in both lists', async () => {
    const c = (await post('/api/customers', { name: 'شركة النور', phone: '0100', address: 'القاهرة' })).body;
    const res = await post(`/api/parties/customer/${c.id}/make-supplier`);
    expect(res.status).toBe(201);
    const s = await Supplier.findByPk(res.body.supplier_id);
    expect([s.name, s.phone, s.address]).toEqual(['شركة النور', '0100', 'القاهرة']);
    expect((await get('/api/customers')).body.find(x => x.id === c.id).supplier_id).toBe(s.id);
    expect((await get('/api/suppliers')).body.find(x => x.id === s.id).linked_customer_id).toBe(c.id);
  });

  test('a supplier can be made a customer too', async () => {
    const s = (await post('/api/suppliers', { name: 'مصنع الأمل' })).body;
    const res = await post(`/api/parties/supplier/${s.id}/make-customer`);
    expect(res.status).toBe(201);
    const c = await Customer.findByPk(res.body.customer_id);
    expect(c.name).toBe('مصنع الأمل');
    expect(c.supplier_id).toBe(s.id);
    expect((await get('/api/suppliers')).body.find(x => x.id === s.id).linked_customer_id).toBe(c.id);
  });

  test('doing it twice is refused and creates nothing more', async () => {
    const c = (await post('/api/customers', { name: 'أ' })).body;
    expect((await post(`/api/parties/customer/${c.id}/make-supplier`)).status).toBe(201);
    expect((await post(`/api/parties/customer/${c.id}/make-supplier`)).status).toBe(409);
    expect(await Supplier.count()).toBe(1);
    const s = await Supplier.findOne();
    expect((await post(`/api/parties/supplier/${s.id}/make-customer`)).status).toBe(409);
    expect(await Customer.count()).toBe(1);
  });

  test('the link cannot be written through the ordinary customer screens', async () => {
    const s = await Supplier.create({ name: 'مورد' });
    const c = (await post('/api/customers', { name: 'عميل', supplier_id: s.id })).body;
    expect((await Customer.findByPk(c.id)).supplier_id).toBeNull();
    await put(`/api/customers/${c.id}`, { name: 'عميل', supplier_id: s.id });
    expect((await Customer.findByPk(c.id)).supplier_id).toBeNull();
  });

  test('unlinking keeps both records; deleting the supplier unlinks its customer', async () => {
    const c = (await post('/api/customers', { name: 'ب' })).body;
    const sid = (await post(`/api/parties/customer/${c.id}/make-supplier`)).body.supplier_id;
    expect((await post(`/api/parties/customer/${c.id}/unlink`)).status).toBe(200);
    expect((await Customer.findByPk(c.id)).supplier_id).toBeNull();
    expect(await Supplier.findByPk(sid)).not.toBeNull();

    await post(`/api/parties/customer/${c.id}/unlink`);
    await Customer.update({ supplier_id: sid }, { where: { id: c.id } });
    expect((await models.sequelize.models.Supplier.findByPk(sid))).not.toBeNull();
    expect((await request(app).delete(`/api/suppliers/${sid}`).set(auth())).status).toBe(200);
    expect((await Customer.findByPk(c.id)).supplier_id).toBeNull();
  });

  test('a user without access to both lists cannot use it', async () => {
    const jwt = require('jsonwebtoken');
    const only = await models.User.create({ username: 'only-customers', password: 'x', role: 'user', permissions: { customers: { view: true, create: true } } });
    const t = jwt.sign({ id: only.id, role: only.role }, process.env.JWT_SECRET || 'secret');
    const c = await Customer.create({ name: 'ج' });
    expect((await request(app).post(`/api/parties/customer/${c.id}/make-supplier`).set({ Authorization: `Bearer ${t}` })).status).toBe(403);
    expect(await Supplier.count()).toBe(0);
  });
});

describe('the combined statement', () => {
  let c, s;
  beforeEach(async () => {
    await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_active: true });
    c = (await post('/api/customers', { name: 'شركة النور' })).body;
    s = (await Supplier.findByPk((await post(`/api/parties/customer/${c.id}/make-supplier`)).body.supplier_id));
    // we buy 10 kg x 50 = 500 from him, sell him 4 kg x 75 = 300, he pays 1000, we pay him 250
    const pi = (await post('/api/purchase-invoices', { supplier_id: s.id, warehouse_id: warehouse.id, date: '2026-03-01', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 10, price: 50 }] })).body;
    expect((await post(`/api/purchase-invoices/${pi.id}/post`)).status).toBe(200);
    const si = (await post('/api/sales-invoices', { customer_id: c.id, warehouse_id: warehouse.id, date: '2026-03-05', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 4, price: 75 }] })).body;
    expect((await post(`/api/sales-invoices/${si.id}/post`)).status).toBe(200);
    expect((await post('/api/finance/cash-receipts', { customer_id: c.id, amount: 1000, date: '2026-03-10' })).status).toBe(201);
    expect((await post('/api/finance/cash-payments', { supplier_id: s.id, amount: 250, date: '2026-03-11' })).status).toBe(201);
  });

  test('both sides in one list of rows, with a running net balance (positive = he owes us)', async () => {
    const res = await get(`/api/parties/customer/${c.id}/statement`);
    expect(res.status).toBe(200);
    expect(res.body.customer.name).toBe('شركة النور');
    expect(res.body.supplier.id).toBe(s.id);
    const rows = res.body.rows.filter(r => !r.isOpening);
    expect(rows.map(r => [r.account, r.type, r.date])).toEqual([
      ['supplier', 'فاتورة شراء', '2026-03-01'],
      ['customer', 'فاتورة بيع', '2026-03-05'],
      ['customer', 'تحصيل', '2026-03-10'],
      ['supplier', 'دفع', '2026-03-11'],
    ]);
    // after each row: -500, -200, -1200, -950
    expect(rows.map(r => r.balance)).toEqual([-500, -200, -1200, -950]);
    expect(res.body.summary).toEqual({ as_customer: -700, as_supplier: -250 + 0, net: -950 });
  });

  test('the separate statements and balances are untouched by the link', async () => {
    const cs = (await get(`/api/customers/${c.id}/statement`)).body;
    expect(cs.map(r => r.type)).toEqual(['فاتورة بيع', 'تحصيل']);
    expect(cs[cs.length - 1].balance).toBe(-700);
    const ss = (await get(`/api/suppliers/${s.id}/statement`)).body;
    expect(ss.map(r => r.type)).toEqual(['فاتورة شراء', 'دفع']);
    expect(ss[ss.length - 1].balance).toBe(250);
    expect(Number((await get('/api/customers')).body.find(x => x.id === c.id).balance)).toBe(-700);
    expect(Number((await get('/api/suppliers')).body.find(x => x.id === s.id).balance)).toBe(250);
  });

  test('net = what he owes us as a customer minus what we owe him as a supplier', async () => {
    const asCustomer = Number((await get('/api/customers')).body.find(x => x.id === c.id).balance);
    const weOwe = Number((await get('/api/suppliers')).body.find(x => x.id === s.id).balance);
    expect((await get(`/api/parties/customer/${c.id}/statement`)).body.summary.net).toBe(asCustomer - weOwe);
  });

  test('from-date folds the earlier rows into one carried-forward line with the same end balance', async () => {
    const res = (await get(`/api/parties/customer/${c.id}/statement?from=2026-03-10`)).body;
    expect(res.rows[0].isOpening).toBe(true);
    expect(res.rows[0].balance).toBe(-200);
    expect(res.rows[0].type).toBe('رصيد مرحّل');
    expect(res.rows.slice(1).map(r => r.type)).toEqual(['تحصيل', 'دفع']);
    expect(res.summary.net).toBe(-950);
  });

  test('a customer that is not linked has no combined statement', async () => {
    const other = (await post('/api/customers', { name: 'غير مرتبط' })).body;
    expect((await get(`/api/parties/customer/${other.id}/statement`)).status).toBe(404);
  });
});
