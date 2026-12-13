const router = require('express').Router();
const { customerStatement } = require('../utils/partyStatements');
const { describeError, errorStatus } = require('../utils/errors');
const { Customer, SalesInvoice, SalesInvoiceItem, SalesReturn, SalesReturnItem, DeliveryNote, Item, CashReceipt, CashPayment, OpeningBalance, Check, sequelize } = require('../models');
const { Op } = require('sequelize');
const { clean } = require('../utils/clean');

// each customer with the balance computed live: posted invoices - receipts - returns - checks + opening
async function withBalances(customers) {
  // Calculate real balance for each customer from invoices - receipts - returns + opening balance
  const ids = customers.map(c => c.id);
  if (ids.length === 0) return [];

  const [invoiceSums] = await sequelize.query(
    `SELECT customer_id, COALESCE(SUM(total),0) as total FROM sales_invoices WHERE status='posted' AND customer_id IN (${ids.join(',')}) GROUP BY customer_id`
  );
  const [receiptSums] = await sequelize.query(
    `SELECT customer_id, COALESCE(SUM(amount),0) as total FROM cash_receipts WHERE customer_id IN (${ids.join(',')}) GROUP BY customer_id`
  );
  // cash paid back to the customer (a refund) puts the balance up again
  const [refundSums] = await sequelize.query(
    `SELECT customer_id, COALESCE(SUM(amount),0) as total FROM cash_payments WHERE customer_id IN (${ids.join(',')}) GROUP BY customer_id`
  );
  const [returnSums] = await sequelize.query(
    `SELECT customer_id, COALESCE(SUM(total),0) as total FROM sales_returns WHERE customer_id IN (${ids.join(',')}) GROUP BY customer_id`
  );
  const [openingSums] = await sequelize.query(
    `SELECT party_id, COALESCE(SUM(debit),0) - COALESCE(SUM(credit),0) as total FROM opening_balances WHERE party_type='customer' AND party_id IN (${ids.join(',')}) GROUP BY party_id`
  );
  const [checkSums] = await sequelize.query(
    `SELECT party_id, COALESCE(SUM(amount),0) as total FROM checks WHERE party_type='customer' AND status != 'bounced' AND party_id IN (${ids.join(',')}) GROUP BY party_id`
  );

  const invMap = {}, recMap = {}, refMap = {}, retMap = {}, openMap = {}, checkMap = {};
  refundSums.forEach(r => { refMap[r.customer_id] = Number(r.total); });
  invoiceSums.forEach(r => { invMap[r.customer_id] = Number(r.total); });
  receiptSums.forEach(r => { recMap[r.customer_id] = Number(r.total); });
  returnSums.forEach(r => { retMap[r.customer_id] = Number(r.total); });
  openingSums.forEach(r => { openMap[r.party_id] = Number(r.total); });
  checkSums.forEach(r => { checkMap[r.party_id] = Number(r.total); });

  const result = customers.map(c => ({
    ...c.toJSON(),
    balance: Math.round(((invMap[c.id] || 0) - (recMap[c.id] || 0) + (refMap[c.id] || 0) - (retMap[c.id] || 0) - (checkMap[c.id] || 0) + (openMap[c.id] || 0)) * 100) / 100,
  }));
  return result;
}

router.get('/', async (req, res) => {
  try {
    const where = {};
    if (req.query.search) where.name = { [Op.like]: `%${req.query.search}%` };
    const customers = await Customer.findAll({ where, order: [['id', 'DESC']] });
    res.json(await withBalances(customers));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Customers who stopped buying but still owe: no posted invoice for `days` days (or ever) and a balance of
// at least `min_balance`, biggest debt first.
router.get('/silent', async (req, res) => {
  try {
    const days = Math.max(parseInt(req.query.days, 10) || 60, 1);
    const minBalance = Number(req.query.min_balance) > 0 ? Number(req.query.min_balance) : 1;
    const customers = await withBalances(await Customer.findAll());
    const debtors = customers.filter(c => c.balance >= minBalance);
    if (!debtors.length) return res.json({ days, min_balance: minBalance, total: 0, rows: [] });
    const ids = debtors.map(c => c.id).join(',');
    const [lastInvoices] = await sequelize.query(`SELECT customer_id, MAX(date) AS last_date FROM sales_invoices WHERE status='posted' AND customer_id IN (${ids}) GROUP BY customer_id`);
    const [lastReceipts] = await sequelize.query(`SELECT customer_id, MAX(date) AS last_date FROM cash_receipts WHERE customer_id IN (${ids}) GROUP BY customer_id`);
    const lastInvoice = Object.fromEntries(lastInvoices.map(r => [r.customer_id, r.last_date]));
    const lastReceipt = Object.fromEntries(lastReceipts.map(r => [r.customer_id, r.last_date]));
    const today = new Date(require('../utils/today').todayStr());
    const daysSince = (d) => (d ? Math.floor((today - new Date(d)) / 86400000) : null);
    const rows = debtors
      .map(c => ({
        id: c.id, name: c.name, phone: c.phone || '', balance: c.balance,
        last_purchase: lastInvoice[c.id] || null, days_silent: daysSince(lastInvoice[c.id]), last_receipt: lastReceipt[c.id] || null,
      }))
      .filter(r => r.last_purchase === null || r.days_silent >= days)
      .sort((x, y) => y.balance - x.balance);
    res.json({ days, min_balance: minBalance, total: Math.round(rows.reduce((sum, r) => sum + r.balance, 0) * 100) / 100, rows });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/:id', async (req, res) => {
  try {
    const c = await Customer.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: 'غير موجود' });
    res.json(c);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/', async (req, res) => {
  try { res.status(201).json(await Customer.create(clean(Customer, req.body, ['balance', 'supplier_id']))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/:id', async (req, res) => {
  try {
    const c = await Customer.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: 'غير موجود' });
    await c.update(clean(Customer, req.body, ['balance', 'supplier_id']));
    res.json(c);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const c = await Customer.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: 'غير موجود' });
    // Deleting a customer would leave its invoices, receipts and checks pointing at nothing
    // (and wipe its statement), so a customer that was ever used can only be deactivated.
    const used = await Promise.all([
      SalesInvoice.count({ where: { customer_id: c.id } }),
      SalesReturn.count({ where: { customer_id: c.id } }),
      DeliveryNote.count({ where: { customer_id: c.id } }),
      CashReceipt.count({ where: { customer_id: c.id } }),
      CashPayment.count({ where: { customer_id: c.id } }),
      Check.count({ where: { party_type: 'customer', party_id: c.id } }),
      OpeningBalance.count({ where: { party_type: 'customer', party_id: c.id } }),
    ]);
    if (used.some(n => n > 0)) {
      return res.status(400).json({ error: 'لا يمكن حذف هذا العميل لأن له فواتير أو حركات مسجلة - يمكنك إلغاء تنشيطه بدلاً من حذفه' });
    }
    await c.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/:id/statement', async (req, res) => {
  try { res.json(await customerStatement(req.params.id, req.query.from, req.query.to)); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
