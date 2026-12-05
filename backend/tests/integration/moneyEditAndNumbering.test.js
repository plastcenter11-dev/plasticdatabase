// Editing a cash receipt / payment (it used to be delete-and-re-enter, which left a gap in the numbers), and
// invoice numbers given at posting, so deleted drafts leave no gap.
const request = require('supertest');
const app = require('../../app');
const models = require('../../models');
const { sequelize, Customer, Supplier, CashReceipt, CashPayment, SalesInvoice, PurchaseInvoice, Stock, FinancialYear, Settings } = models;
const { syncDb, truncateAll } = require('../helpers/db');
const { makeAuthToken, makeWarehouse, makeItem, makeCustomer, makeSupplier } = require('../helpers/fixtures');

let token, warehouse, item, customer, customer2, supplier;
const auth = () => ({ Authorization: `Bearer ${token}` });
const post = (url, body) => request(app).post(url).set(auth()).send(body);
const put = (url, body) => request(app).put(url).set(auth()).send(body);
const del = (url) => request(app).delete(url).set(auth());
const bal = async (Model, id) => Number((await Model.findByPk(id)).balance);

beforeAll(async () => { await syncDb(); });
afterAll(async () => { await sequelize.close(); });
beforeEach(async () => {
  await truncateAll();
  token = await makeAuthToken();
  warehouse = await makeWarehouse();
  item = await makeItem();
  customer = await makeCustomer();
  customer2 = await makeCustomer({ name: 'عميل تاني' });
  supplier = await makeSupplier();
  await Stock.create({ item_id: item.id, warehouse_id: warehouse.id, quantity: 100, weight: 1000 });
});

describe('editing a cash receipt', () => {
  test('a new amount moves the balance by the difference and keeps the number', async () => {
    const r = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 1000, date: '2026-03-01' })).body;
    expect(await bal(Customer, customer.id)).toBe(-1000);
    const res = await put(`/api/finance/cash-receipts/${r.id}`, { customer_id: customer.id, amount: 1200, date: '2026-03-02', notes: 'تصحيح' });
    expect(res.status).toBe(200);
    expect(await bal(Customer, customer.id)).toBe(-1200);
    const saved = await CashReceipt.findByPk(r.id);
    expect(saved.receipt_no).toBe(r.receipt_no);
    expect(String(saved.date).slice(0, 10)).toBe('2026-03-02');
    expect(await CashReceipt.count()).toBe(1);
  });

  test('moved to another customer: the first gets it back, the second is credited', async () => {
    const r = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 500, date: '2026-03-01' })).body;
    expect((await put(`/api/finance/cash-receipts/${r.id}`, { customer_id: customer2.id, amount: 500 })).status).toBe(200);
    expect(await bal(Customer, customer.id)).toBe(0);
    expect(await bal(Customer, customer2.id)).toBe(-500);
  });

  test('zero / negative amounts and a missing customer are refused, nothing changes', async () => {
    const r = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 300, date: '2026-03-01' })).body;
    expect((await put(`/api/finance/cash-receipts/${r.id}`, { amount: 0 })).status).toBe(400);
    expect((await put(`/api/finance/cash-receipts/${r.id}`, { amount: -5 })).status).toBe(400);
    expect((await put(`/api/finance/cash-receipts/${r.id}`, { amount: 10, customer_id: null })).status).toBe(400);
    expect(await bal(Customer, customer.id)).toBe(-300);
  });

  test('a receipt in a closed year cannot be edited, and none can be moved into one', async () => {
    const y = await FinancialYear.create({ name: '2025', start_date: '2025-01-01', end_date: '2025-12-31' });
    await FinancialYear.create({ name: '2026', start_date: '2026-01-01', end_date: '2026-12-31', is_active: true });
    const old = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 100, date: '2025-06-01' })).body;
    const now = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 100, date: '2026-06-01' })).body;
    await y.update({ is_closed: true });
    expect((await put(`/api/finance/cash-receipts/${old.id}`, { amount: 150 })).status).toBe(400);
    expect((await put(`/api/finance/cash-receipts/${now.id}`, { amount: 100, date: '2025-07-01' })).status).toBe(400);
    expect(await bal(Customer, customer.id)).toBe(-200);
  });

  test('a cash discount cannot be turned into a receipt by editing', async () => {
    const d = (await post('/api/finance/cash-receipts', { customer_id: customer.id, amount: 50, date: '2026-03-01', payment_method: 'خصم نقدي' })).body;
    expect((await put(`/api/finance/cash-receipts/${d.id}`, { amount: 50, payment_method: 'نقدي' })).status).toBe(400);
    expect((await put(`/api/finance/cash-receipts/${d.id}`, { amount: 60, payment_method: 'خصم نقدي' })).status).toBe(200);
    expect(await bal(Customer, customer.id)).toBe(-60);
  });

  test('the payment made with an invoice: editing it changes what the invoice shows as paid', async () => {
    const inv = (await post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: warehouse.id, date: '2026-03-01', tax_rate: 0, paid: 300, items: [{ item_id: item.id, quantity: 1, weight: 10, price: 100 }] })).body;
    expect((await post(`/api/sales-invoices/${inv.id}/post`, {})).status).toBe(200);
    const r = await CashReceipt.findOne();
    expect(Number(r.amount)).toBe(300);
    expect((await put(`/api/finance/cash-receipts/${r.id}`, { amount: 400 })).status).toBe(200);
    const after = await SalesInvoice.findByPk(inv.id);
    expect(Number(after.paid)).toBe(400);
    expect(Number(after.remaining)).toBe(600);
    expect(await bal(Customer, customer.id)).toBe(600);
  });
});

describe('editing a cash payment', () => {
  test('to a supplier: new amount moves the supplier balance', async () => {
    const p = (await post('/api/finance/cash-payments', { supplier_id: supplier.id, amount: 1000, date: '2026-03-01' })).body;
    expect((await put(`/api/finance/cash-payments/${p.id}`, { supplier_id: supplier.id, amount: 700 })).status).toBe(200);
    expect(await bal(Supplier, supplier.id)).toBe(-700);
    expect((await CashPayment.findByPk(p.id)).payment_no).toBe(p.payment_no);
  });

  test('changed from a supplier payment to a customer refund: both balances follow', async () => {
    const p = (await post('/api/finance/cash-payments', { supplier_id: supplier.id, amount: 200, date: '2026-03-01' })).body;
    expect((await put(`/api/finance/cash-payments/${p.id}`, { supplier_id: null, customer_id: customer.id, amount: 200 })).status).toBe(200);
    expect(await bal(Supplier, supplier.id)).toBe(0);
    expect(await bal(Customer, customer.id)).toBe(200);
    expect((await put(`/api/finance/cash-payments/${p.id}`, { supplier_id: supplier.id, customer_id: customer.id, amount: 200 })).status).toBe(400);
  });
});

describe('invoice numbers are given when posting: no gaps from deleted drafts', () => {
  const draft = (o = {}) => post('/api/sales-invoices', { customer_id: customer.id, warehouse_id: warehouse.id, date: '2026-03-01', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 1, price: 10 }], ...o });

  test('a draft has a temporary number; posting gives the next real number', async () => {
    const a = (await draft()).body;
    expect(a.invoice_no).toBe(`مسودة-${a.id}`);
    expect((await post(`/api/sales-invoices/${a.id}/post`, {})).status).toBe(200);
    expect((await SalesInvoice.findByPk(a.id)).invoice_no).toBe('SI-000001');
  });

  test('deleted drafts in between leave no gap', async () => {
    const a = (await draft()).body, b = (await draft()).body, c = (await draft()).body, d = (await draft()).body;
    expect((await del(`/api/sales-invoices/${b.id}`)).status).toBe(200);
    expect((await post('/api/sales-invoices/bulk-delete', { ids: [c.id] })).status).toBe(200);
    for (const x of [d, a]) expect((await post(`/api/sales-invoices/${x.id}/post`, {})).status).toBe(200);
    expect((await SalesInvoice.findByPk(d.id)).invoice_no).toBe('SI-000001');
    expect((await SalesInvoice.findByPk(a.id)).invoice_no).toBe('SI-000002');
  });

  test('the posted number is the one on the stock movement and on the invoice payment', async () => {
    const a = (await draft({ paid: 5 })).body;
    await post(`/api/sales-invoices/${a.id}/post`, {});
    const no = (await SalesInvoice.findByPk(a.id)).invoice_no;
    expect(await models.StockMovement.count({ where: { reference: no } })).toBe(1);
    expect((await CashReceipt.findOne()).notes).toBe(`دفعة فاتورة بيع ${no}`);
  });

  test('a number typed by hand (automatic numbering off) is kept when posting', async () => {
    await Settings.upsert({ key: 'opt_auto_numbering', value: 'false' });
    const a = (await draft({ invoice_no: 'يدوي-77' })).body;
    expect(a.invoice_no).toBe('يدوي-77');
    await post(`/api/sales-invoices/${a.id}/post`, {});
    expect((await SalesInvoice.findByPk(a.id)).invoice_no).toBe('يدوي-77');
  });

  test('purchase invoices work the same way', async () => {
    const mk = () => post('/api/purchase-invoices', { supplier_id: supplier.id, warehouse_id: warehouse.id, date: '2026-03-01', tax_rate: 0, items: [{ item_id: item.id, quantity: 1, weight: 1, price: 10 }] });
    const a = (await mk()).body, b = (await mk()).body;
    expect(a.invoice_no).toBe(`مسودة-${a.id}`);
    expect((await del(`/api/purchase-invoices/${a.id}`)).status).toBe(200);
    expect((await post(`/api/purchase-invoices/${b.id}/post`, {})).status).toBe(200);
    expect((await PurchaseInvoice.findByPk(b.id)).invoice_no).toBe('PI-000001');
  });
});
