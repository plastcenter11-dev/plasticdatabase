const router = require('express').Router();
const { supplierStatement } = require('../utils/partyStatements');
const { describeError, errorStatus } = require('../utils/errors');
const { Supplier, Customer, PurchaseInvoice, PurchaseInvoiceItem, PurchaseReturn, PurchaseReturnItem, Item, CashPayment, OpeningBalance, Check, sequelize } = require('../models');
const { Op } = require('sequelize');
const { clean } = require('../utils/clean');

router.get('/', async (req, res) => {
  try {
    const where = {};
    if (req.query.search) where.name = { [Op.like]: `%${req.query.search}%` };
    const suppliers = await Supplier.findAll({ where, order: [['id', 'DESC']] });

    const ids = suppliers.map(s => s.id);
    if (ids.length === 0) return res.json([]);

    const [invoiceSums] = await sequelize.query(
      `SELECT supplier_id, COALESCE(SUM(total),0) as total FROM purchase_invoices WHERE status='posted' AND supplier_id IN (${ids.join(',')}) GROUP BY supplier_id`
    );
    const [paymentSums] = await sequelize.query(
      `SELECT supplier_id, COALESCE(SUM(amount),0) as total FROM cash_payments WHERE supplier_id IN (${ids.join(',')}) GROUP BY supplier_id`
    );
    const [returnSums] = await sequelize.query(
      `SELECT supplier_id, COALESCE(SUM(total),0) as total FROM purchase_returns WHERE supplier_id IN (${ids.join(',')}) GROUP BY supplier_id`
    );
    const [openingSums] = await sequelize.query(
      `SELECT party_id, COALESCE(SUM(credit),0) - COALESCE(SUM(debit),0) as total FROM opening_balances WHERE party_type='supplier' AND party_id IN (${ids.join(',')}) GROUP BY party_id`
    );
    const [checkSums] = await sequelize.query(
      `SELECT party_id, COALESCE(SUM(amount),0) as total FROM checks WHERE party_type='supplier' AND status != 'bounced' AND party_id IN (${ids.join(',')}) GROUP BY party_id`
    );

    const invMap = {}, payMap = {}, retMap = {}, openMap = {}, checkMap = {};
    invoiceSums.forEach(r => { invMap[r.supplier_id] = Number(r.total); });
    paymentSums.forEach(r => { payMap[r.supplier_id] = Number(r.total); });
    returnSums.forEach(r => { retMap[r.supplier_id] = Number(r.total); });
    openingSums.forEach(r => { openMap[r.party_id] = Number(r.total); });
    checkSums.forEach(r => { checkMap[r.party_id] = Number(r.total); });

    // the customer record of a supplier that is also a customer (routes/parties.js)
    const linked = await Customer.findAll({ where: { supplier_id: ids }, attributes: ['id', 'supplier_id'] });
    const linkMap = Object.fromEntries(linked.map(c => [c.supplier_id, c.id]));

    res.json(suppliers.map(s => ({
      ...s.toJSON(),
      linked_customer_id: linkMap[s.id] || null,
      balance: Math.round(((invMap[s.id] || 0) - (payMap[s.id] || 0) - (retMap[s.id] || 0) - (checkMap[s.id] || 0) + (openMap[s.id] || 0)) * 100) / 100,
    })));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/:id', async (req, res) => {
  try {
    const s = await Supplier.findByPk(req.params.id);
    if (!s) return res.status(404).json({ error: 'غير موجود' });
    res.json(s);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/', async (req, res) => {
  try { res.status(201).json(await Supplier.create(clean(Supplier, req.body, ['balance']))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/:id', async (req, res) => {
  try {
    const s = await Supplier.findByPk(req.params.id);
    if (!s) return res.status(404).json({ error: 'غير موجود' });
    await s.update(clean(Supplier, req.body, ['balance']));
    res.json(s);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const s = await Supplier.findByPk(req.params.id);
    if (!s) return res.status(404).json({ error: 'غير موجود' });
    // Same reason as customers: a used supplier can only be deactivated, not deleted.
    const used = await Promise.all([
      PurchaseInvoice.count({ where: { supplier_id: s.id } }),
      PurchaseReturn.count({ where: { supplier_id: s.id } }),
      CashPayment.count({ where: { supplier_id: s.id } }),
      Check.count({ where: { party_type: 'supplier', party_id: s.id } }),
      OpeningBalance.count({ where: { party_type: 'supplier', party_id: s.id } }),
    ]);
    if (used.some(n => n > 0)) {
      return res.status(400).json({ error: 'لا يمكن حذف هذا المورد لأن له فواتير أو حركات مسجلة - يمكنك إلغاء تنشيطه بدلاً من حذفه' });
    }
    await s.destroy();
    await Customer.update({ supplier_id: null }, { where: { supplier_id: s.id } });   // its customer record stays, unlinked
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/:id/statement', async (req, res) => {
  try { res.json(await supplierStatement(req.params.id, req.query.from, req.query.to)); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
