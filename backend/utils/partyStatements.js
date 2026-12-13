'use strict';

// Account statements, one function per kind of account, shared by the customer and supplier routes and by the
// combined statement of a party that is both (routes/parties.js).
//
// Sign conventions (they differ on purpose, each is the natural one for its screen):
//   customer: balance = debit - credit  (positive: the customer owes us)
//   supplier: balance = credit - debit  (positive: we owe the supplier)
// Every row has `debit` and `credit` in its own account's terms.

const {
  SalesInvoice, SalesInvoiceItem, SalesReturn, SalesReturnItem, CashReceipt, CashPayment,
  PurchaseInvoice, PurchaseInvoiceItem, PurchaseReturn, PurchaseReturnItem, OpeningBalance, Check, Item,
} = require('../models');

// Everything dated before `from` is folded into one carried-forward opening balance, so the running balance column
// stays correct although only the movements inside [from, to] are listed.
function build(allMovements, openingTotal, sign, from, to) {
  const before = from ? allMovements.filter(m => m.date < from) : [];
  const inRange = allMovements.filter(m => (!from || m.date >= from) && (!to || m.date <= to));
  const carryForward = openingTotal + before.reduce((sum, m) => sum + sign * (m.debit - m.credit), 0);
  let balance = carryForward;
  const movements = [...inRange];
  if (carryForward || from) movements.unshift({ date: null, type: from ? 'رصيد مرحّل' : 'رصيد افتتاحي', reference: '-', debit: 0, credit: 0, balance: carryForward, isOpening: true });
  movements.forEach(m => { if (!m.isOpening) { balance += sign * (m.debit - m.credit); m.balance = balance; } });
  return movements;
}

async function customerStatement(customerId, from, to) {
  const invoices = await SalesInvoice.findAll({
    where: { customer_id: customerId, status: 'posted' },
    include: [{ model: SalesInvoiceItem, as: 'items', include: [{ model: Item, attributes: ['id', 'name', 'code', 'is_stockable'] }] }],
    order: [['date', 'ASC']],
  });
  const receipts = await CashReceipt.findAll({ where: { customer_id: customerId }, order: [['date', 'ASC']] });
  const refunds = await CashPayment.findAll({ where: { customer_id: customerId }, order: [['date', 'ASC']] });
  const returns = await SalesReturn.findAll({
    where: { customer_id: customerId },
    include: [{ model: SalesReturnItem, as: 'items', include: [{ model: Item, attributes: ['id', 'name', 'code'] }] }],
    order: [['date', 'ASC']],
  });
  const opening = await OpeningBalance.findAll({ where: { party_type: 'customer', party_id: customerId } });
  const openingTotal = opening.reduce((sum, o) => sum + Number(o.debit || 0) - Number(o.credit || 0), 0);
  const checks = await Check.findAll({ where: { party_type: 'customer', party_id: customerId }, order: [['date', 'ASC']] });
  const allMovements = [
    ...invoices.map(i => ({ date: i.date, type: 'فاتورة بيع', reference: i.invoice_no, debit: Number(i.total), credit: 0, invoice_id: i.id, items: i.items, subtotal: Number(i.subtotal || 0), discount: Number(i.discount || 0), tax_rate: Number(i.tax_rate || 0), tax_amount: Number(i.tax_amount || 0) })),
    ...receipts.map(r => ({ date: r.date, type: r.payment_method === 'خصم نقدي' ? 'خصم نقدي' : 'تحصيل', reference: r.receipt_no, debit: 0, credit: Number(r.amount) })),
    ...refunds.map(r => ({ date: r.date, type: 'رد نقدية', reference: r.payment_no, debit: Number(r.amount), credit: 0 })),
    ...returns.map(r => ({ date: r.date, type: 'مرتجع بيع', reference: r.return_no, debit: 0, credit: Number(r.total), items: r.items, subtotal: Number(r.total) - Number(r.tax_amount || 0), discount: 0, tax_rate: Number(r.tax_rate || 0), tax_amount: Number(r.tax_amount || 0) })),
    ...checks.flatMap(c => {
      const rows = [{ date: c.date, type: 'شيك', reference: c.check_no, debit: 0, credit: Number(c.amount), check_due_date: c.due_date, check_status: c.status }];
      if (c.status === 'bounced') {
        rows.push({ date: c.bounced_date || c.date, type: 'شيك مرتد', reference: c.check_no, debit: Number(c.amount), credit: 0, check_bounced_date: c.bounced_date || c.date });
      }
      return rows;
    }),
  ].sort((a, b) => new Date(a.date) - new Date(b.date));
  return build(allMovements, openingTotal, 1, from, to);
}

async function supplierStatement(supplierId, from, to) {
  const invoices = await PurchaseInvoice.findAll({
    where: { supplier_id: supplierId, status: 'posted' },
    include: [{ model: PurchaseInvoiceItem, as: 'items', include: [{ model: Item, attributes: ['id', 'name', 'code'] }] }],
    order: [['date', 'ASC']],
  });
  const payments = await CashPayment.findAll({ where: { supplier_id: supplierId }, order: [['date', 'ASC']] });
  const returns = await PurchaseReturn.findAll({
    where: { supplier_id: supplierId },
    include: [{ model: PurchaseReturnItem, as: 'items', include: [{ model: Item, attributes: ['id', 'name', 'code'] }] }],
    order: [['date', 'ASC']],
  });
  const opening = await OpeningBalance.findAll({ where: { party_type: 'supplier', party_id: supplierId } });
  const openingTotal = opening.reduce((sum, o) => sum + Number(o.credit || 0) - Number(o.debit || 0), 0);
  const checks = await Check.findAll({ where: { party_type: 'supplier', party_id: supplierId }, order: [['date', 'ASC']] });
  const allMovements = [
    ...invoices.map(i => ({ date: i.date, type: 'فاتورة شراء', reference: i.invoice_no, debit: 0, credit: Number(i.total), invoice_id: i.id, items: i.items, subtotal: Number(i.subtotal || 0), discount: Number(i.discount || 0), tax_rate: Number(i.tax_rate || 0), tax_amount: Number(i.tax_amount || 0) })),
    ...payments.map(p => ({ date: p.date, type: p.payment_method === 'خصم نقدي' ? 'خصم نقدي' : 'دفع', reference: p.payment_no, debit: Number(p.amount), credit: 0 })),
    ...returns.map(r => ({ date: r.date, type: 'مرتجع شراء', reference: r.return_no, debit: Number(r.total), credit: 0, items: r.items, subtotal: Number(r.total) - Number(r.tax_amount || 0), discount: 0, tax_rate: Number(r.tax_rate || 0), tax_amount: Number(r.tax_amount || 0) })),
    ...checks.flatMap(c => {
      const rows = [{ date: c.date, type: 'شيك', reference: c.check_no, debit: Number(c.amount), credit: 0, check_due_date: c.due_date, check_status: c.status }];
      if (c.status === 'bounced') {
        rows.push({ date: c.bounced_date || c.date, type: 'شيك مرتد', reference: c.check_no, debit: 0, credit: Number(c.amount), check_bounced_date: c.bounced_date || c.date });
      }
      return rows;
    }),
  ].sort((a, b) => new Date(a.date) - new Date(b.date));
  return build(allMovements, openingTotal, -1, from, to);
}

// One party that is both a customer and a supplier, seen as a single account in "what he owes us" terms
// (positive: he owes us net; negative: we owe him net). A supplier row's debit/credit already mean the same thing
// for that figure as a customer row's (a payment to him is a debit: it raises what he owes us).
async function combinedStatement(customerId, supplierId, from, to) {
  const customerRows = await customerStatement(customerId, from, to);
  const supplierRows = await supplierStatement(supplierId, from, to);
  const open = (rows) => rows.find(r => r.isOpening);
  const asCustomer = open(customerRows)?.balance || 0;                  // owes us
  const asSupplier = -(open(supplierRows)?.balance || 0);               // owes us (a supplier balance is what we owe him)
  const rows = [
    ...customerRows.filter(r => !r.isOpening).map(r => ({ ...r, account: 'customer' })),
    ...supplierRows.filter(r => !r.isOpening).map(r => ({ ...r, account: 'supplier' })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.account === b.account ? 0 : a.account === 'customer' ? -1 : 1)));

  const carry = asCustomer + asSupplier;
  let balance = carry;
  const movements = rows.map(r => { balance += r.debit - r.credit; return { ...r, balance }; });
  const opening = { date: null, type: from ? 'رصيد مرحّل' : 'رصيد افتتاحي', reference: '-', debit: 0, credit: 0, balance: carry, isOpening: true, as_customer: asCustomer, as_supplier: asSupplier };
  const lastCustomer = [...customerRows].reverse()[0]?.balance || 0;
  const lastSupplier = -([...supplierRows].reverse()[0]?.balance || 0);
  return {
    rows: (carry || from || movements.length) ? [opening, ...movements] : movements,
    summary: { as_customer: lastCustomer, as_supplier: lastSupplier, net: balance },
  };
}

module.exports = { customerStatement, supplierStatement, combinedStatement };
