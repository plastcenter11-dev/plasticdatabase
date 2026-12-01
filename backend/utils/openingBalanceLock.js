'use strict';

// An opening balance is part of every statement from the very first day. Once a year is closed, adding or
// removing one for somebody who already has records in the closed period would change the closed books, so it is
// refused (re-open the year to correct it). A customer or supplier who is new since then can still be given one.

const { Op } = require('sequelize');
const models = require('../models');
const { closedRanges } = require('./closedView');

const LOCKED = 'لا يمكن إضافة أو حذف رصيد افتتاحي هنا: الرصيد ده جزء من سنة مالية مقفولة. أعد فتح السنة أولاً من إعدادات السنوات المالية.';

async function openingBalanceError({ party_type, party_id, financial_year_id }) {
  const [closed] = await closedRanges();
  if (!closed) return null;
  const { FinancialYear, OpeningBalance, SalesInvoice, SalesReturn, CashReceipt, CashPayment, PurchaseInvoice, PurchaseReturn, Check } = models;

  const lockedYears = (await FinancialYear.findAll()).filter(y => y.is_closed || String(y.end_date) <= closed.end).map(y => y.id);
  if (financial_year_id && lockedYears.includes(Number(financial_year_id))) return LOCKED;
  if (!party_id) return null;

  const date = { [Op.lte]: closed.end };
  const customer = party_type === 'customer';
  const owner = customer ? { customer_id: party_id } : { supplier_id: party_id };
  const history = [
    [customer ? SalesInvoice : PurchaseInvoice, { ...owner, status: 'posted', date }],
    [customer ? SalesReturn : PurchaseReturn, { ...owner, date }],
    ...(customer ? [[CashReceipt, { ...owner, date }]] : []),
    [CashPayment, { ...owner, date }],
    [Check, { party_type, party_id, date }],
    ...(lockedYears.length ? [[OpeningBalance, { party_type, party_id, financial_year_id: lockedYears }]] : []),
  ];
  for (const [model, where] of history) if (await model.count({ where })) return LOCKED;
  return null;
}

module.exports = { openingBalanceError, LOCKED };
