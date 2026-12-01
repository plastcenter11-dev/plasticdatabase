// The heavy screens ask the server for one page at a time: the same filtering, searching and sorting as before,
// the same rows as the full list, and totals that cover everything. Without ?page the routes answer as before.

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const models = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');
const { BUSY } = require('../../utils/writeTransaction');

const { sequelize, User, DeliveryNote, DeliveryNoteItem, CashReceipt, CashPayment, StockMovement, ItemAssembly, ItemAssemblyComponent, FinancialYear } = models;
const SECRET = process.env.JWT_SECRET || 'secret';
let admin, clerk, ahmed, sami, supplier, a, b, w1;
const tokenFor = (u) => jwt.sign({ id: u.id, role: u.role }, SECRET);
const get = (url, params = {}, user = admin) => request(app).get(url).query(params).set({ Authorization: `Bearer ${tokenFor(user)}` });
const body = async (url, params, user) => { const r = await get(url, params, user); expect([r.status, r.body.error]).toEqual([200, undefined]); return r.body; };

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  admin = await User.create({ username: 'boss', password: 'x', role: 'admin', permissions: {} });
  clerk = await User.create({ username: 'clerk', password: 'x', role: 'user', permissions: { delivery_notes: ['view'], cash_receipts: ['view'], stock: ['view'] } });
  ahmed = await makeCustomer({ name: 'أحمد للبلاستيك' });
  sami = await makeCustomer({ name: 'سامي 50% تجارة' });
  supplier = await makeSupplier({ name: 'مورد الخامات' });
  a = await makeItem({ name: 'شفاف' });
  b = await makeItem({ name: 'ملون' });
  w1 = await makeWarehouse({ name: 'W1' });
});

describe('delivery notes', () => {
  // notes 1..12: odd ones for ahmed, even ones for sami; every third holds item b; weights 12 kg down to 1 kg
  beforeEach(async () => {
    for (let n = 1; n <= 12; n++) {
      const note = await DeliveryNote.create({ note_no: n, date: `2026-${String(n).padStart(2, '0')}-10`, status: n <= 4 ? 'delivered' : 'pending', customer_id: n % 2 ? ahmed.id : sami.id, warehouse_id: w1.id });
      await DeliveryNoteItem.create({ note_id: note.id, item_id: n % 3 ? a.id : b.id, net_weight: 13 - n, roll_count: 1 });
      if (n === 2) await DeliveryNoteItem.create({ note_id: note.id, item_id: b.id, net_weight: 100, roll_count: 1 });
    }
  });
  const nos = async (params, user) => (await body('/api/delivery-notes', { page: 1, limit: 50, ...params }, user)).rows.map(r => r.note_no);

  test('without ?page the whole list comes back, as before', async () => {
    const all = await body('/api/delivery-notes');
    expect(Array.isArray(all) && all.length).toBe(12);
  });

  test('pages, newest first, with their lines, and every note on exactly one page', async () => {
    const first = await body('/api/delivery-notes', { page: 1, limit: 5 });
    expect([first.total, first.pages, first.page]).toEqual([12, 3, 1]);
    expect(first.rows.map(r => r.note_no)).toEqual([12, 11, 10, 9, 8]);
    expect(first.rows[0].Customer.name).toBe(sami.name);
    expect(first.rows[0].items[0].Item.name).toBeTruthy();
    const rest = [await body('/api/delivery-notes', { page: 2, limit: 5 }), await body('/api/delivery-notes', { page: 3, limit: 5 })];
    expect([...first.rows, ...rest[0].rows, ...rest[1].rows].map(r => r.id)).toEqual((await body('/api/delivery-notes')).map(r => r.id));
  });

  test('a page past the end is the last one', async () => {
    const res = await body('/api/delivery-notes', { page: 99, limit: 5 });
    expect([res.page, res.rows.map(r => r.note_no)]).toEqual([3, [2, 1]]);
  });

  test('search by number or customer name; a % typed in the box is only a character', async () => {
    expect(await nos({ search: '1' })).toEqual([12, 11, 10, 1]);
    expect(await nos({ search: 'أحمد' })).toEqual([11, 9, 7, 5, 3, 1]);
    expect(await nos({ search: '50%' })).toEqual([12, 10, 8, 6, 4, 2]);
    expect(await nos({ search: '%' })).toEqual([12, 10, 8, 6, 4, 2]);
    expect(await nos({ search: "x' OR 1=1 --" })).toEqual([]);
  });

  test('the header filters, alone and together', async () => {
    expect(await nos({ status: 'delivered' })).toEqual([4, 3, 2, 1]);
    expect(await nos({ party_id: ahmed.id, status: 'pending' })).toEqual([11, 9, 7, 5]);
    expect(await nos({ item_id: b.id })).toEqual([12, 9, 6, 3, 2]);
    expect(await nos({ item_id: b.id, party_id: sami.id, from: '2026-03-01', to: '2026-12-31' })).toEqual([12, 6]);
    expect(await nos({ item_id: '1 OR 1=1' })).toEqual([]);
  });

  test('sorting, both ways', async () => {
    expect(await nos({ sort: 'note_no', dir: 'asc' })).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(await nos({ sort: 'date', dir: 'desc' })).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    expect(await nos({ sort: 'weight', dir: 'desc' })).toEqual([2, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect((await nos({ sort: 'weight', dir: 'asc' }))[0]).toBe(12);
    expect((await nos({ sort: 'customer', dir: 'asc' })).slice(0, 6).every(n => n % 2 === 1)).toBe(true);
    expect((await nos({ sort: 'status', dir: 'asc' })).slice(0, 4).sort()).toEqual([1, 2, 3, 4]);
    expect(await nos({ sort: 'nonsense; DROP TABLE users', dir: 'asc' })).toHaveLength(12);
  });

  test('the newest notes of one customer, to copy from', async () => {
    const res = await body('/api/delivery-notes', { page: 1, limit: 3, party_id: ahmed.id });
    expect([res.rows.map(r => r.note_no), res.total]).toEqual([[11, 9, 7], 6]);
  });

  test('a limited user gets no notes of a closed year, and the count agrees', async () => {
    await DeliveryNote.create({ note_no: 90, date: '2025-06-01', status: 'delivered', customer_id: ahmed.id, warehouse_id: w1.id });
    await FinancialYear.create({ name: '2025', start_date: '2025-01-01', end_date: '2025-12-31', is_closed: true });
    expect((await body('/api/delivery-notes', { page: 1 })).total).toBe(13);
    const res = await body('/api/delivery-notes', { page: 1 }, clerk);
    expect([res.total, res.rows.some(r => r.note_no === 90)]).toEqual([12, false]);
    expect((await body('/api/delivery-notes', { page: 1, from: '2025-01-01' }, clerk)).total).toBe(12);
  });
});

describe('cash receipts and payments', () => {
  beforeEach(async () => {
    for (let n = 1; n <= 7; n++) await CashReceipt.create({ receipt_no: `CR-00000${n}`, date: '2026-03-01', customer_id: n % 2 ? ahmed.id : sami.id, amount: n * 10, payment_method: 'نقدي' });
    await CashReceipt.create({ receipt_no: 'CR-000099', date: '2026-03-01', customer_id: ahmed.id, amount: 999, payment_method: 'خصم نقدي' });
    await CashPayment.create({ payment_no: 'CP-000001', date: '2026-03-01', supplier_id: supplier.id, amount: 40, payment_method: 'نقدي' });
    await CashPayment.create({ payment_no: 'CP-000002', date: '2026-03-02', customer_id: sami.id, amount: 5, payment_method: 'نقدي' });
  });

  test('a page, with the count and total of all of them (discounts are listed apart)', async () => {
    const res = await body('/api/finance/cash-receipts', { page: 2, limit: 3 });
    expect([res.rows.map(r => r.receipt_no), res.total, res.pages]).toEqual([['CR-000004', 'CR-000003', 'CR-000002'], 7, 3]);
    expect(res.summary).toEqual({ count: 7, total: 280 });
    expect((await body('/api/finance/cash-receipts', { page: 1, kind: 'discount' })).summary).toEqual({ count: 1, total: 999 });
  });

  test('searching narrows the rows but not the totals of the screen', async () => {
    const res = await body('/api/finance/cash-receipts', { page: 1, search: 'سامي' });
    expect([res.total, res.summary]).toEqual([3, { count: 7, total: 280 }]);
    expect((await body('/api/finance/cash-receipts', { page: 1, search: '000005' })).rows).toHaveLength(1);
  });

  test('payments are found by the supplier or the customer they were paid to', async () => {
    const find = async (search) => (await body('/api/finance/cash-payments', { page: 1, search })).rows.map(r => r.payment_no);
    expect(await find('الخامات')).toEqual(['CP-000001']);
    expect(await find('سامي')).toEqual(['CP-000002']);
    expect((await body('/api/finance/cash-payments', { page: 1 })).summary).toEqual({ count: 2, total: 45 });
    expect(await body('/api/finance/cash-payments')).toHaveLength(2);
  });
});

describe('stock movements and assemblies', () => {
  const move = (movement_type, item, description) => StockMovement.create({ item_id: item.id, warehouse_id: w1.id, movement_type, quantity: 1, weight: 5, date: '2026-03-01', description });

  test('manual movements only, by type and by item name or note', async () => {
    await move('إضافة', a, 'توريد'); await move('صرف', b, 'عينة'); await move('تعديل جرد', a, ''); await move('فاتورة بيع', a, 'فاتورة');
    const find = async (params) => (await body('/api/stock/adjustments', { page: 1, ...params })).rows.map(r => `${r.movement_type} ${r.Item.name}`);
    expect(await find({})).toEqual(['تعديل جرد شفاف', 'صرف ملون', 'إضافة شفاف']);
    expect(await find({ type: 'صرف' })).toEqual(['صرف ملون']);
    expect(await find({ search: 'شفاف' })).toEqual(['تعديل جرد شفاف', 'إضافة شفاف']);
    expect(await find({ search: 'عينة', type: 'إضافة' })).toEqual([]);
  });

  test('assemblies by the assembled item, with every choice of the filter whatever the page', async () => {
    for (const [item, kg] of [[a, 1], [b, 2], [a, 3]]) {
      const made = await ItemAssembly.create({ date: '2026-03-01', assembled_item_id: item.id, assembled_qty: 1, assembled_weight: kg, warehouse_id: w1.id, output_warehouse_id: w1.id });
      await ItemAssemblyComponent.create({ assembly_id: made.id, item_id: b.id, quantity: 1, weight: kg, warehouse_id: w1.id });
    }
    const res = await body('/api/stock/assemblies', { page: 1, limit: 1, assembled: 'شفاف' });
    expect([res.total, res.pages, Number(res.rows[0].assembled_weight)]).toEqual([2, 2, 3]);
    expect(res.rows[0].components[0].Item.name).toBe('ملون');
    expect([...res.summary.assembled].sort()).toEqual(['شفاف', 'ملون'].sort());
    expect(await body('/api/stock/assemblies')).toHaveLength(3);
  });
});

describe('when the program is busy saving', () => {
  afterEach(() => jest.restoreAllMocks());

  test('the person is told so, not "unexpected error"', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(sequelize, 'transaction').mockRejectedValueOnce(Object.assign(new Error(BUSY), { status: 503, userMessage: true }));
    const res = await request(app).post('/api/finance/cash-receipts').set({ Authorization: `Bearer ${tokenFor(admin)}` }).send({ customer_id: ahmed.id, amount: 5, date: '2026-03-01' });
    expect([res.status, res.body.error]).toEqual([503, BUSY]);
  });

  test('other unexpected failures still show no details', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(sequelize, 'transaction').mockRejectedValueOnce(new Error('secret table detail'));
    const res = await request(app).post('/api/finance/cash-receipts').set({ Authorization: `Bearer ${tokenFor(admin)}` }).send({ customer_id: ahmed.id, amount: 5, date: '2026-03-01' });
    expect(res.status).toBe(500);
    expect(res.body.error).not.toContain('secret');
  });
});
