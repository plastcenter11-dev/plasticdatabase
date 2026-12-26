const request = require('supertest');
const express = require('express');
const { sequelize, StockMovement } = require('../../models');
const { syncDb, truncateAll } = require('../helpers/db');
const { makeAuthToken, makeWarehouse, makeItem } = require('../helpers/fixtures');

const app = express();
app.use(express.json());
app.use('/api/stock', require('../../routes/stock'));

let token, warehouse, item;
const auth = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });

beforeEach(async () => {
  await truncateAll();
  token = await makeAuthToken();
  warehouse = await makeWarehouse();
  item = await makeItem();
});

describe('GET /api/stock/adjustments', () => {
  test('only returns manual adjustment types, excluding invoice/transfer/assembly-generated movements', async () => {
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'إضافة', quantity: 1, weight: 10, date: '2026-01-01', description: '', reference: 'A' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'صرف', quantity: 1, weight: 5, date: '2026-01-01', description: '', reference: 'B' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'تعديل جرد', quantity: 1, weight: 20, date: '2026-01-01', description: '', reference: 'C' });
    // Movements generated elsewhere in the app - should NOT show up here.
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'فاتورة شراء', quantity: 1, weight: 30, date: '2026-01-01', description: '', reference: 'D' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'تحويل داخل', quantity: 1, weight: 40, date: '2026-01-01', description: '', reference: 'E' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'تحويل خارج', quantity: 1, weight: 40, date: '2026-01-01', description: '', reference: 'F' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'تركيب', quantity: 1, weight: 50, date: '2026-01-01', description: '', reference: 'G' });

    const res = await request(app).get('/api/stock/adjustments').set(auth());
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(3);
    const types = res.body.map(r => r.movement_type).sort();
    expect(types).toEqual(['إضافة', 'تعديل جرد', 'صرف'].sort());
  });

  test('type query param still filters to just that one type', async () => {
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'إضافة', quantity: 1, weight: 10, date: '2026-01-01', description: '', reference: 'A' });
    await StockMovement.create({ item_id: item.id, warehouse_id: warehouse.id, movement_type: 'صرف', quantity: 1, weight: 5, date: '2026-01-01', description: '', reference: 'B' });

    const res = await request(app).get('/api/stock/adjustments').query({ type: 'صرف' }).set(auth());
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(1);
    expect(res.body[0].movement_type).toBe('صرف');
  });
});

describe('non-stock items in manual adjustments', () => {
  const { Stock } = require('../../models');
  const body = (it, extra = {}) => ({ item_id: it.id, movement_type: 'صرف', quantity: 1, weight: 5, unit_price: 10, date: '2026-01-01', ...extra });

  test('POST for a non-stock item records the movement with no warehouse and creates no Stock row', async () => {
    const service = await makeItem({ is_stockable: false });
    const res = await request(app).post('/api/stock/adjustments').set(auth()).send(body(service, { warehouse_id: warehouse.id }));
    expect(res.status).toBe(201);
    expect(res.body.warehouse_id).toBeNull();
    expect(await Stock.count({ where: { item_id: service.id } })).toBe(0);
  });

  test('POST for a stock item without a warehouse is rejected', async () => {
    const res = await request(app).post('/api/stock/adjustments').set(auth()).send(body(item));
    expect(res.status).toBe(400);
  });

  test('DELETE of a no-warehouse movement succeeds and touches no stock', async () => {
    const service = await makeItem({ is_stockable: false });
    const created = await request(app).post('/api/stock/adjustments').set(auth()).send(body(service));
    const del = await request(app).delete(`/api/stock/adjustments/${created.body.id}`).set(auth());
    expect(del.status).toBe(200);
    expect(await Stock.count({ where: { item_id: service.id } })).toBe(0);
  });

  test('POST for a stock item still moves stock as before', async () => {
    const res = await request(app).post('/api/stock/adjustments').set(auth()).send(body(item, { movement_type: 'إضافة', warehouse_id: warehouse.id }));
    expect(res.status).toBe(201);
    const stock = await Stock.findOne({ where: { item_id: item.id, warehouse_id: warehouse.id } });
    expect(Number(stock.weight)).toBe(5);
  });
});

// «جرد أول المدة» is filled from the balances at the moment it was opened, so it says what it saw.
describe('a stock count made from a screen that may be out of date', () => {
  const { Stock } = require('../../models');
  const post = (extra) => request(app).post('/api/stock/adjustments').set(auth())
    .send({ item_id: item.id, warehouse_id: warehouse.id, date: '2026-01-01', ...extra });
  const balance = async () => {
    const s = await Stock.findOne({ where: { item_id: item.id, warehouse_id: warehouse.id } });
    return { quantity: Number(s.quantity), weight: Number(s.weight) };
  };

  beforeEach(async () => { await post({ movement_type: 'إضافة', quantity: 10, weight: 100 }); });

  test('is saved when the balance is still what the screen saw', async () => {
    const res = await post({ movement_type: 'تعديل جرد', quantity: 8, weight: 75.5, expected_quantity: 10, expected_weight: 100 });
    expect(res.status).toBe(201);
    expect(await balance()).toEqual({ quantity: 8, weight: 75.5 });
  });

  test('is refused, with the balance as it is now, when stock moved meanwhile', async () => {
    await post({ movement_type: 'صرف', quantity: 3, weight: 30 });
    const movements = await StockMovement.count();
    const res = await post({ movement_type: 'تعديل جرد', quantity: 10, weight: 100, expected_quantity: 10, expected_weight: 100 });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'STOCK_CHANGED', quantity: 7, weight: 70 });
    expect(await balance()).toEqual({ quantity: 7, weight: 70 });
    expect(await StockMovement.count()).toBe(movements);
  });

  test('an item with no stock yet is expected at zero', async () => {
    const other = await makeItem();
    const res = await post({ item_id: other.id, movement_type: 'تعديل جرد', quantity: 1, weight: 9, expected_quantity: 0, expected_weight: 0 });
    expect(res.status).toBe(201);
  });
});
