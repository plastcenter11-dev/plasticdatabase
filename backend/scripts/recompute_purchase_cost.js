// Sets every stockable item's cost (purchase_price) to the price of its NEWEST purchase BY DATE, the rule the
// program follows since 2026-12-14 (utils/purchaseCost.js): net of discounts, with its share of the invoice
// discount and VAT. Items that were never bought, assembled items and the like are left alone.
//
//   node scripts/recompute_purchase_cost.js           -> shows what would change, writes nothing
//   node scripts/recompute_purchase_cost.js --apply   -> writes it (take a backup first)
require('dotenv').config();
const path = require('path');
const { sequelize, Item } = require(path.join(__dirname, '..', 'models'));
const { lastPurchaseCost } = require(path.join(__dirname, '..', 'utils', 'purchaseCost'));

const apply = process.argv.includes('--apply');

(async () => {
  const items = await Item.findAll({ where: { is_stockable: true }, order: [['code', 'ASC']] });
  const changes = [];
  for (const item of items) {
    const price = await lastPurchaseCost(item.id);
    if (price > 0 && Math.abs(price - Number(item.purchase_price || 0)) >= 0.005) changes.push({ item, old: Number(item.purchase_price || 0), now: price });
  }
  console.log(`${changes.length} item(s) to change ${apply ? '(WRITING)' : '(nothing written - add --apply to write)'}:`);
  for (const c of changes) {
    console.log(`  ${c.item.code} ${c.item.name}: ${c.old} -> ${c.now}`);
    if (apply) await c.item.update({ purchase_price: c.now });
  }
  await sequelize.close();
})().catch(err => { console.error(err.message); process.exit(1); });
