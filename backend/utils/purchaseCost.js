'use strict';

// An item's cost (items.purchase_price) is the price of its NEWEST purchase BY DATE: the line's price net of
// its own discount, plus its share of the invoice discount and of the VAT (VAT stays inside the cost), per kg
// (or per piece when the line has no weight). The user's choice (2026-12-14): a purchase dated January that is
// posted after an April one does not replace April's price. Two posted purchases on the same date: the one
// entered later (higher invoice id) wins.
//
// Used when a purchase invoice is posted and when a posted one has its date or prices corrected.

const { PurchaseInvoice, PurchaseInvoiceItem, Item } = require('../models');

// the price a purchase line gives the item: net of discounts, with its share of the invoice discount and tax
function effectivePrice(line, header) {
  const wt = Number(line.weight || 0);
  const unit = wt > 0 ? wt : Number(line.quantity || 0);
  if (!(unit > 0)) return 0;
  const itemNet = Number(line.total || 0);
  const sub = Number(header.subtotal || 0);
  const taxShare = sub > 0 ? Number(header.tax_amount || 0) * (itemNet / sub) : 0;
  const discShare = sub > 0 ? Number(header.discount || 0) * (itemNet / sub) : 0;
  return Math.round(((itemNet - discShare + taxShare) / unit) * 100) / 100;
}

// the cost from the newest posted purchase of the item (null when it was never bought, or no line gives a price)
async function lastPurchaseCost(itemId, t) {
  const lines = await PurchaseInvoiceItem.findAll({
    where: { item_id: itemId },
    include: [{ model: PurchaseInvoice, where: { status: 'posted' }, required: true, attributes: ['id', 'date', 'subtotal', 'discount', 'tax_amount'] }],
    order: [[PurchaseInvoice, 'date', 'DESC'], [PurchaseInvoice, 'id', 'DESC'], ['id', 'DESC']],
    limit: 20,
    transaction: t,
  });
  for (const line of lines) {
    const price = effectivePrice(line, line.PurchaseInvoice);
    if (price > 0) return price;
  }
  return null;
}

// set the item's cost from its newest purchase (a stockable item only; nothing changes when there is none)
async function refreshPurchaseCost(itemId, t) {
  const item = await Item.findByPk(itemId, { transaction: t });
  if (!item?.is_stockable) return;
  const price = await lastPurchaseCost(itemId, t);
  if (price > 0 && Math.abs(price - Number(item.purchase_price || 0)) >= 0.005) {
    await item.update({ purchase_price: price }, { transaction: t });
  }
}

module.exports = { effectivePrice, lastPurchaseCost, refreshPurchaseCost };
