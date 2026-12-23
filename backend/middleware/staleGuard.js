// "Someone else changed this record after you opened it" (found 2026-12-23: two people editing the same record from
// their own screens, the later save silently wiped the earlier person's change, because the whole form is saved).
//
// The screen sends the record's `updatedAt` as it looked when the edit form was opened, in the X-Record-Version header
// of the PUT (frontend/src/utils/recordVersions.js). If the record has changed since, the save is refused with 409 and
// nothing is written; the person closes the form, opens it again (now showing the new data) and repeats the change.
// A PUT without the header (scripts, older screens) is not checked, so nothing that worked before stops working.
//
// Only edits through these endpoints are guarded. Moving a customer's balance (receipts, invoices) does not count as a
// change: it is done with an increment, which leaves updated_at alone. One small window remains: two saves that land in
// the very same moment after both passed this check (the second one then wins, as before).

const models = require('../models');
const { auth } = require('./auth');

const HEADER = 'x-record-version';
const MESSAGE = 'السجل ده اتعدّل من شخص تاني بعد ما فتحته. اقفل الشاشة وافتحها تاني علشان تشوف آخر تعديل، وبعدين اعمل تعديلك.';

// PUT path (under /api) -> model name
const TARGETS = [
  [/^\/items\/(\d+)$/, 'Item'],
  [/^\/customers\/(\d+)$/, 'Customer'],
  [/^\/suppliers\/(\d+)$/, 'Supplier'],
  [/^\/warehouses\/(\d+)$/, 'Warehouse'],
  [/^\/delivery-notes\/(\d+)$/, 'DeliveryNote'],
  [/^\/sales-invoices\/(\d+)$/, 'SalesInvoice'],
  [/^\/purchase-invoices\/(\d+)$/, 'PurchaseInvoice'],
  [/^\/finance\/cash-receipts\/(\d+)$/, 'CashReceipt'],
  [/^\/finance\/cash-payments\/(\d+)$/, 'CashPayment'],
  [/^\/finance\/checks\/(\d+)$/, 'Check'],
  [/^\/finance\/expenses\/(\d+)$/, 'Expense'],
  [/^\/finance\/other-income\/(\d+)$/, 'OtherIncome'],
  [/^\/stock\/adjustments\/(\d+)$/, 'StockMovement'],
  [/^\/stock\/assemblies\/(\d+)$/, 'ItemAssembly'],
  [/^\/employees\/(\d+)$/, 'Employee'],
  [/^\/financial-years\/(\d+)$/, 'FinancialYear'],
  [/^\/categories\/(\d+)$/, 'Category'],
  [/^\/item-types\/(\d+)$/, 'ItemType'],
  [/^\/users\/(\d+)$/, 'User'],
];

function staleGuard(req, res, next) {
  if (req.method !== 'PUT') return next();
  const sent = req.get(HEADER);
  if (!sent) return next();
  const hit = TARGETS.find(([re]) => re.test(req.path));
  const Model = hit && models[hit[1]];
  const expected = Date.parse(sent);
  if (!Model || Number.isNaN(expected)) return next();
  const id = Number(req.path.match(hit[0])[1]);
  // who is asking is settled first: an unsigned request learns nothing about the record
  return auth(req, res, async () => {
    try {
      const attr = Model._timestampAttributes && Model._timestampAttributes.updatedAt;
      if (!attr) return next();
      const record = await Model.findByPk(id, { attributes: ['id', attr] });
      if (!record) return next();                                     // the route answers "not found" itself
      const current = new Date(record.get(attr)).getTime();
      if (current !== expected) return res.status(409).json({ error: MESSAGE, code: 'STALE_RECORD' });
      return next();
    } catch (err) { return next(err); }
  });
}

module.exports = { staleGuard, STALE_MESSAGE: MESSAGE, HEADER, TARGETS };
