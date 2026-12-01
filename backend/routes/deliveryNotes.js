const router = require('express').Router();
const { describeError, errorStatus } = require('../utils/errors');
const { writeTransaction } = require('../utils/writeTransaction');
const { DeliveryNote, DeliveryNoteItem, Customer, Item, SalesInvoice, SalesInvoiceItem, Stock, StockMovement, CashReceipt, Check, sequelize } = require('../models');
const { closedYearError } = require('../utils/financialYear');
const { QueryTypes, Op } = require('sequelize');
const { clean } = require('../utils/clean');
const { nextNumber } = require('../utils/numbering');
const { lockStock, lockMany } = require('../utils/stockOps');
const { bump, lockParty } = require('../utils/balances');
const { dateError } = require('../utils/dateGuard');
const { listBalances } = require('../utils/stockBalances');
const { wantsPage, listPage, dateRange, like } = require('../utils/listPage');

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const NOTE_PARTS = [{ model: Customer, attributes: ['id', 'name'] }, { model: DeliveryNoteItem, as: 'items', include: [{ model: Item, attributes: ['id', 'code', 'name', 'sale_price'] }] }];

// the screen's search, header filters and sorting, done by the database
function notePage(req) {
  const { search, status, party_id, item_id, sort, dir } = req.query;
  const where = dateRange(req, {});
  if (status) where.status = String(status);
  if (party_id) where.customer_id = Number(party_id) || 0;
  if (item_id) where.id = { [Op.in]: sequelize.literal(`(SELECT note_id FROM delivery_note_items WHERE item_id = ${Number(item_id) || 0})`) };
  if (search) {
    where[Op.or] = [
      sequelize.where(sequelize.cast(sequelize.col('DeliveryNote.note_no'), 'CHAR'), { [Op.like]: like(search) }),
      { '$Customer.name$': { [Op.like]: like(search) } },
    ];
  }
  const d = dir === 'desc' ? 'DESC' : 'ASC';
  const SORTS = {
    note_no: ['note_no', d], date: ['date', d], customer: [Customer, 'name', d],
    weight: [sequelize.literal('(SELECT COALESCE(SUM(w.net_weight), 0) FROM delivery_note_items w WHERE w.note_id = `DeliveryNote`.`id`)'), d],
    status: [sequelize.literal('CAST(`DeliveryNote`.`status` AS CHAR)'), d],
  };
  return listPage(req, {
    Model: DeliveryNote, where, include: NOTE_PARTS, idInclude: [{ model: Customer, attributes: [], required: false }],
    order: [...(Object.hasOwn(SORTS, sort) ? [SORTS[sort]] : []), ['id', 'DESC']],
  });
}

router.get('/', async (req, res) => {
  try {
    if (wantsPage(req)) return res.json(await notePage(req));
    res.json(await DeliveryNote.findAll({ include: NOTE_PARTS, order: [['id', 'DESC']] }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// The number proposed for the invoice when a note is posted: one after the highest plain number used so far
// (numbers with letters, such as SI-000014, are a different series and are left out). Only a suggestion: it can
// be changed, and a number already in use is still refused when posting.
router.get('/next-invoice-no', async (req, res) => {
  try {
    const [row] = await sequelize.query("SELECT MAX(CAST(invoice_no AS UNSIGNED)) AS n FROM sales_invoices WHERE invoice_no REGEXP '^[0-9]+$'", { type: QueryTypes.SELECT });
    res.json({ invoice_no: String(Number(row?.n || 0) + 1) });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// balances for the warning before posting a note (readable with the delivery-notes permission)
router.get('/stock-balances', async (req, res) => {
  try { res.json(await listBalances()); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/:id', async (req, res) => {
  try {
    const n = await DeliveryNote.findByPk(req.params.id, { include: [Customer, { model: DeliveryNoteItem, as: 'items', include: [Item] }] });
    if (!n) return res.status(404).json({ error: 'غير موجود' });
    res.json(n);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/', async (req, res) => {
  const t = await writeTransaction();
  try {
    const { items } = req.body;
    const data = clean(DeliveryNote, req.body, ['status', 'invoice_no', 'note_no']);
    const badDate = dateError(data.date);
    if (badDate) { await t.rollback(); return res.status(400).json({ error: badDate }); }
    const closedErr = await closedYearError(data.date, t);
    if (closedErr) { await t.rollback(); return res.status(400).json({ error: closedErr }); }
    data.note_no = await nextNumber('DN', t);
    const note = await DeliveryNote.create(data, { transaction: t });
    if (items?.length) await DeliveryNoteItem.bulkCreate(items.map(i => ({ ...i, note_id: note.id })), { transaction: t });
    await t.commit();
    res.status(201).json(await DeliveryNote.findByPk(note.id, { include: [{ model: DeliveryNoteItem, as: 'items' }] }));
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const note = await DeliveryNote.findByPk(req.params.id, { transaction: t });
    if (!note) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (note.status === 'delivered') { await t.rollback(); return res.status(400).json({ error: 'لا يمكن تعديل إذن تم ترحيله' }); }
    const { items } = req.body;
    const data = clean(DeliveryNote, req.body, ['status', 'invoice_no', 'note_no']);
    const badDate = dateError(data.date);
    if (badDate) { await t.rollback(); return res.status(400).json({ error: badDate }); }
    // the date it will have: a note left from a closed year is edited by moving it into an open one
    const closedErr = await closedYearError(data.date || note.date, t);
    if (closedErr) { await t.rollback(); return res.status(400).json({ error: closedErr }); }
    await note.update(data, { transaction: t });
    // the lines are replaced by the edited ones
    if (Array.isArray(items)) {
      await DeliveryNoteItem.destroy({ where: { note_id: note.id }, transaction: t });
      if (items.length) await DeliveryNoteItem.bulkCreate(items.map(({ id, ...i }) => ({ ...i, note_id: note.id })), { transaction: t });
    }
    await t.commit();
    res.json(await DeliveryNote.findByPk(note.id, { include: [{ model: DeliveryNoteItem, as: 'items' }] }));
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/:id/deliver', async (req, res) => {
  const t = await writeTransaction();
  try {
    // Lock the row to prevent race conditions
    const note = await DeliveryNote.findByPk(req.params.id, {
      include: [{ model: DeliveryNoteItem, as: 'items', include: [Item] }],
      lock: t.LOCK.UPDATE,
      transaction: t,
    });
    if (!note) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (note.status === 'delivered') { await t.rollback(); return res.status(400).json({ error: 'تم ترحيل هذا الإذن مسبقاً' }); }
    const closedErr = await closedYearError(note.date, t);
    if (closedErr) { await t.rollback(); return res.status(400).json({ error: closedErr }); }

    const { invoice_no, warehouse_id, items: pricedItems, payments } = req.body;
    const effectiveWarehouseId = warehouse_id ? Number(warehouse_id) : note.warehouse_id;

    // Cash and a check can both be registered at once - a customer might pay
    // part cash, part check, for a combined amount that need not match the
    // invoice total either.
    for (const p of (payments || [])) {
      const pErr = await closedYearError(p.date || note.date, t);
      if (pErr) { await t.rollback(); return res.status(400).json({ error: pErr }); }
      if (p.method === 'check' && !p.check_no) { await t.rollback(); return res.status(400).json({ error: 'أدخل رقم الشيك' }); }
      if (!(Number(p.amount) > 0)) { await t.rollback(); return res.status(400).json({ error: 'أدخل قيمة الدفعة' }); }
    }

    // Prices are entered at delivery/posting time, keyed by delivery-note item id
    const priceMap = {}, taxMap = {};
    (pricedItems || []).forEach(pi => {
      priceMap[pi.item_id] = Number(pi.price || 0);
      if (pi.tax_rate) taxMap[pi.item_id] = Number(pi.tax_rate);
    });

    const invoiceNumber = invoice_no || await nextNumber('SI', t);
    const items = note.items || [];
    const invoiceItems = items.map(i => {
      const weight = Number(i.net_weight || i.gross_weight || 0);
      const rollCount = Number(i.roll_count || 0);
      const price = priceMap[i.item_id] || 0;
      const taxRate = taxMap[i.item_id] || 0;
      // the line total is before tax, like on every other invoice; tax is kept on the invoice header.
      // Every money figure is kept to the piastre (never rounded to the pound) so it matches the VAT return.
      const lineTotal = r2(weight * price);
      return { item_id: i.item_id, quantity: rollCount, weight, price, total: lineTotal, _tax: r2(lineTotal * taxRate / 100) };
    });
    const subtotal = r2(invoiceItems.reduce((s, i) => s + i.total, 0));
    const taxTotal = r2(invoiceItems.reduce((s, i) => s + i._tax, 0));
    const total = r2(subtotal + taxTotal);
    // the invoice's tax rate is the share of tax actually charged (0 when nothing is taxed), so the
    // reports that take VAT out of the billed amount see the true rate rather than the default 14
    const effectiveTaxRate = subtotal > 0 ? Math.round(taxTotal / subtotal * 10000) / 100 : 0;

    await lockParty(Customer, note.customer_id, t);
    const inv = await SalesInvoice.create({
      invoice_no: invoiceNumber, date: note.date, customer_id: note.customer_id,
      delivery_note_id: note.id, warehouse_id: effectiveWarehouseId, status: 'posted',
      subtotal, tax_rate: effectiveTaxRate, tax_amount: taxTotal, total, remaining: total,
    }, { transaction: t });

    if (invoiceItems.length) {
      await SalesInvoiceItem.bulkCreate(invoiceItems.map(({ _tax, ...i }) => ({ ...i, invoice_id: inv.id, discount: 0 })), { transaction: t });
    }

    if (note.customer_id) {
      await bump(Customer, note.customer_id, total, t);

      let cashPaid = 0;
      // Optional payment(s) collected at posting time - not required to match
      // the invoice total (customer may pay partially, in full, or a mix of
      // cash and check for a different combined amount than owed today).
      for (const p of (payments || [])) {
        if (p.method === 'cash') {
          // noted with the invoice number, like a payment typed on a sales invoice, so the invoice
          // shows it as paid and deleting the receipt puts it back to unpaid
          await CashReceipt.create({
            receipt_no: await nextNumber('CR', t),
            date: p.date || note.date, customer_id: note.customer_id, amount: Number(p.amount),
            payment_method: 'نقدي', notes: `دفعة فاتورة بيع ${invoiceNumber}`,
          }, { transaction: t });
          cashPaid += Number(p.amount);
          await bump(Customer, note.customer_id, -Number(p.amount), t);
        } else if (p.method === 'check') {
          await Check.create({
            check_no: p.check_no, date: p.date || note.date, due_date: p.due_date || p.date || note.date,
            party_type: 'customer', party_id: note.customer_id, amount: Number(p.amount),
            bank_name: p.bank_name || '', status: 'pending', notes: `دفعة فاتورة بيع ${invoiceNumber}`,
          }, { transaction: t });
          await bump(Customer, note.customer_id, -Number(p.amount), t);
        }
      }
      // the cash taken now is what the invoice shows as paid (checks are tracked on the checks screen)
      if (cashPaid > 0) await inv.update({ paid: cashPaid, remaining: total - cashPaid }, { transaction: t });
    }

    // Decrement stock for each delivered item (every row it touches is locked first, in a fixed order)
    if (effectiveWarehouseId) {
      await lockMany(items.filter(i => !i.Item || i.Item.is_stockable).map(i => ({ item_id: i.item_id, warehouse_id: effectiveWarehouseId })), t);
      for (const item of items) {
        const weight = Number(item.net_weight || item.gross_weight || 0);
        const rollCount = Number(item.roll_count || 0);
        if (weight <= 0 && rollCount <= 0) continue;
        const price = priceMap[item.item_id] || 0;
        // A non-stock line (service, cylinder...) is still billed on the invoice, but it
        // has no balance to move and no stock movement to record.
        if (item.Item && !item.Item.is_stockable) {
          if (price > 0) await Item.update({ sale_price: price }, { where: { id: item.item_id }, transaction: t });
          continue;
        }
        const stock = await lockStock(item.item_id, effectiveWarehouseId, t);
        await stock.update({ quantity: Number(stock.quantity) - rollCount, weight: Number(stock.weight || 0) - weight }, { transaction: t });
        if (price > 0) await Item.update({ sale_price: price }, { where: { id: item.item_id }, transaction: t });
        await StockMovement.create({
          item_id: item.item_id, warehouse_id: effectiveWarehouseId,
          movement_type: 'فاتورة بيع', quantity: rollCount, weight,
          unit_price: price, date: note.date,
          description: `إذن تسليم رقم ${note.note_no}`, reference: String(note.note_no),
        }, { transaction: t });
      }
    }

    await note.update({ status: 'delivered', invoice_no: invoiceNumber, warehouse_id: effectiveWarehouseId }, { transaction: t });
    await t.commit();

    res.json({ message: 'تم الترحيل', invoice_id: inv.id, invoice_no: invoiceNumber });
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/:id', async (req, res) => {
  try {
    const n = await DeliveryNote.findByPk(req.params.id);
    if (!n) return res.status(404).json({ error: 'غير موجود' });
    if (n.status === 'delivered') return res.status(400).json({ error: 'لا يمكن حذف إذن تم ترحيله' });
    await n.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
