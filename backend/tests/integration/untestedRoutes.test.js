// The four routes no test reached before 2026-12-14 (found by comparing every route with every test file):
// editing / deleting an "other income", the reorder-level report, and the stock balances a sales invoice
// screen reads to warn before taking out more than a warehouse holds. Editing an expense is covered with
// other income: both follow the same rules (a closed year locks the record by its OLD date and its new one,
// and an edited amount must stay above zero, as on add).

const request = require('supertest');
const app = require('../../app');
const { sequelize, Stock, FinancialYear, OtherIncome, Expense } = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeAuthToken, makeWarehouse, makeItem } = require('../helpers/fixtures');

let token;
const auth = () => ({ Authorization: `Bearer ${token}` });
const get = (url) => request(app).get(url).set(auth());
const post = (url, body) => request(app).post(url).set(auth()).send(body);
const put = (url, body) => request(app).put(url).set(auth()).send(body);
const del = (url) => request(app).delete(url).set(auth());

const CLOSED = '2026-06-10';   // inside the year closed below
const OPEN = '2027-03-10';     // after every closed year
const closeYear = () => FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_active: false, is_closed: true });

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => { await truncateAll(); token = await makeAuthToken(); });

// other income and expenses: the same edit / delete rules
describe.each([
  ['other income', '/api/finance/other-income', OtherIncome],
  ['expense', '/api/finance/expenses', Expense],
])('editing and deleting an %s', (_label, url, Model) => {
  const add = async (date = OPEN, amount = 500) => {
    const r = await post(url, { date, description: 'إيجار', amount, category: 'عام' });
    expect(r.status).toBe(201);
    return r.body;
  };

  test('an edit saves the new amount, description and date', async () => {
    const row = await add();
    const r = await put(`${url}/${row.id}`, { date: '2027-04-01', description: 'إيجار مخزن', amount: 750, category: 'عام' });
    expect(r.status).toBe(200);
    const saved = await Model.findByPk(row.id);
    expect(Number(saved.amount)).toBe(750);
    expect(saved.description).toBe('إيجار مخزن');
    expect(String(saved.date)).toBe('2027-04-01');
  });

  test('an edit to an amount of zero, below zero or not a number is refused, and nothing changes', async () => {
    const row = await add();
    for (const amount of [0, -100, 'abc']) {
      const r = await put(`${url}/${row.id}`, { date: OPEN, description: 'إيجار', amount });
      expect(r.status).toBe(400);
    }
    expect(Number((await Model.findByPk(row.id)).amount)).toBe(500);
  });

  test('an edit that leaves the amount out keeps it', async () => {
    const row = await add();
    const r = await put(`${url}/${row.id}`, { description: 'وصف جديد' });
    expect(r.status).toBe(200);
    expect(Number((await Model.findByPk(row.id)).amount)).toBe(500);
  });

  test('a delete removes it; a missing one is 404', async () => {
    const row = await add();
    expect((await del(`${url}/${row.id}`)).status).toBe(200);
    expect(await Model.findByPk(row.id)).toBeNull();
    expect((await del(`${url}/${row.id}`)).status).toBe(404);
    expect((await put(`${url}/${row.id}`, { amount: 5 })).status).toBe(404);
  });

  test('a closed year: its record cannot be edited, deleted, or moved out of it by changing the date', async () => {
    const row = await add(CLOSED);
    await closeYear();
    expect((await put(`${url}/${row.id}`, { amount: 999 })).status).toBe(400);
    // moving it to an open date would take it out of the closed year's figures: refused too
    expect((await put(`${url}/${row.id}`, { date: OPEN, amount: 999 })).status).toBe(400);
    expect((await del(`${url}/${row.id}`)).status).toBe(400);
    const saved = await Model.findByPk(row.id);
    expect(Number(saved.amount)).toBe(500);
    expect(String(saved.date)).toBe(CLOSED);
  });

  test('a closed year: an open record cannot be moved into it', async () => {
    await closeYear();
    const row = await add(OPEN);
    expect((await put(`${url}/${row.id}`, { date: CLOSED })).status).toBe(400);
    expect(String((await Model.findByPk(row.id)).date)).toBe(OPEN);
  });
});

describe('the reorder-level report', () => {
  test('lists a stockable item at or below its reorder level (all warehouses added up), and nothing else', async () => {
    const w1 = await makeWarehouse({ name: 'W1' });
    const w2 = await makeWarehouse({ name: 'W2' });
    const low = await makeItem({ name: 'تحت الحد', reorder_level: 100 });
    const exact = await makeItem({ name: 'على الحد بالظبط', reorder_level: 100 });
    const enough = await makeItem({ name: 'فوق الحد', reorder_level: 100 });
    const noLevel = await makeItem({ name: 'من غير حد', reorder_level: 0 });
    const empty = await makeItem({ name: 'مفيش منه خالص', reorder_level: 50 });
    const service = await makeItem({ name: 'خدمة', reorder_level: 100, is_stockable: false });
    await Stock.create({ item_id: low.id, warehouse_id: w1.id, quantity: 1, weight: 30 });
    await Stock.create({ item_id: low.id, warehouse_id: w2.id, quantity: 1, weight: 40 });      // 70 in all
    await Stock.create({ item_id: exact.id, warehouse_id: w1.id, quantity: 1, weight: 60 });
    await Stock.create({ item_id: exact.id, warehouse_id: w2.id, quantity: 1, weight: 40 });    // 100 = the level
    await Stock.create({ item_id: enough.id, warehouse_id: w1.id, quantity: 1, weight: 60 });
    await Stock.create({ item_id: enough.id, warehouse_id: w2.id, quantity: 1, weight: 41 });   // 101
    await Stock.create({ item_id: noLevel.id, warehouse_id: w1.id, quantity: 0, weight: 0 });

    const r = await get('/api/items/reports/reorder');
    expect(r.status).toBe(200);
    const names = r.body.map(i => i.name).sort();
    expect(names).toEqual(['تحت الحد', 'على الحد بالظبط', 'مفيش منه خالص'].sort());
    expect(names).not.toContain(service.name);
  });
});

describe('the stock balances behind the sales invoice warning', () => {
  test('one row per item and warehouse, with the item name and whether it is stockable', async () => {
    const w1 = await makeWarehouse({ name: 'W1' });
    const w2 = await makeWarehouse({ name: 'W2' });
    const a = await makeItem({ name: 'صنف أ' });
    await Stock.create({ item_id: a.id, warehouse_id: w1.id, quantity: 3, weight: 120.5 });
    await Stock.create({ item_id: a.id, warehouse_id: w2.id, quantity: 1, weight: 10 });

    const r = await get('/api/sales-invoices/stock-balances');
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(2);
    const inW1 = r.body.find(s => s.warehouse_id === w1.id);
    expect(Number(inW1.weight)).toBe(120.5);
    expect(Number(inW1.quantity)).toBe(3);
    expect(inW1.Item).toMatchObject({ id: a.id, name: 'صنف أ', is_stockable: true });
  });

  test('needs a signed-in user', async () => {
    expect((await request(app).get('/api/sales-invoices/stock-balances')).status).toBe(401);
  });
});
