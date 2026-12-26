const router = require('express').Router();
const { describeError, errorStatus } = require('../utils/errors');
const { writeTransaction } = require('../utils/writeTransaction');
const { Op } = require('sequelize');
const { clean } = require('../utils/clean');
const { lockStock } = require('../utils/stockOps');
const { closedYearError } = require('../utils/financialYear');
const { wantsPage, listPage, dateRange, like } = require('../utils/listPage');
const { Stock, StockMovement, WarehouseTransfer, WarehouseTransferItem, ItemAssembly, ItemAssemblyComponent, Item, Warehouse, Category, ItemType, sequelize } = require('../models');

// A manual stock movement dated inside a closed (or protected) financial year is refused, exactly like a
// financial document: the stock history of a closed year cannot be changed. Returns true when it answered 400.
async function refuseClosed(res, t, ...dates) {
  for (const d of dates) {
    const err = await closedYearError(d, t);
    if (err) { await t.rollback(); res.status(400).json({ error: err }); return true; }
  }
  return false;
}

// Manual stock-adjustment types, as opposed to StockMovement rows generated
// automatically by invoices/transfers/assemblies (which have their own
// dedicated pages and shouldn't clutter this one).
const MANUAL_ADJUSTMENT_TYPES = ['إضافة', 'صرف', 'تعديل جرد'];

// Stock Adjustments
router.get('/adjustments', async (req, res) => {
  try {
    const where = { movement_type: req.query.type ? req.query.type : { [Op.in]: MANUAL_ADJUSTMENT_TYPES } };
    if (wantsPage(req)) {
      dateRange(req, where);
      if (req.query.search) {
        const match = { [Op.like]: like(req.query.search) };
        where[Op.or] = [{ description: match }, { '$Item.name$': match }];
      }
      return res.json(await listPage(req, {
        Model: StockMovement, where, order: [['id', 'DESC']],
        include: [{ model: Item, attributes: ['id', 'code', 'name'] }, { model: Warehouse, attributes: ['id', 'name'] }],
        idInclude: [{ model: Item, attributes: [], required: false }],
      }));
    }
    res.json(await StockMovement.findAll({ where, include: [{ model: Item, attributes: ['id', 'code', 'name'] }, { model: Warehouse, attributes: ['id', 'name'] }], order: [['id', 'DESC']] }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// A non-stock item (service, cylinder, etc.) has no warehouse and no balance:
// the movement is still recorded (price/description/date) but never touches Stock.
async function isStockableItem(item_id, t) {
  const item = await Item.findByPk(item_id, { transaction: t });
  return !!item?.is_stockable;
}

// Transfers and assemblies move real stock, so a non-stock item (service, cylinder...)
// has no business in them. Returns an error message, or null when every id is a stock item.
async function nonStockItemError(item_ids, t) {
  const ids = [...new Set((item_ids || []).filter(Boolean).map(Number))];
  if (!ids.length) return null;
  const bad = await Item.findAll({ where: { id: ids, is_stockable: false }, attributes: ['name'], transaction: t });
  return bad.length ? `صنف لا مخزني لا يمكن استخدامه هنا: ${bad.map(b => b.name).join('، ')}` : null;
}

router.post('/adjustments', async (req, res) => {
  const t = await writeTransaction();
  try {
    if (await refuseClosed(res, t, req.body.date)) return;
    const { item_id, quantity, weight, movement_type } = req.body;
    if (!(await isStockableItem(item_id, t))) {
      const movement = await StockMovement.create({ ...req.body, warehouse_id: null }, { transaction: t });
      await t.commit();
      return res.status(201).json(movement);
    }
    const warehouse_id = req.body.warehouse_id;
    if (!warehouse_id) { await t.rollback(); return res.status(400).json({ error: 'اختر المخزن' }); }
    const movement = await StockMovement.create(clean(StockMovement, req.body), { transaction: t });
    let stock = await lockStock(item_id, warehouse_id, t);
    // «تعديل جرد» replaces the balance. A screen that was filled earlier says what it saw (expected_*): if the balance
    // moved since (a sale, a purchase...), writing the old figures would erase that movement, so it is refused.
    if (movement_type !== 'إضافة' && movement_type !== 'صرف'
        && ((req.body.expected_quantity !== undefined && Number(req.body.expected_quantity) !== Number(stock.quantity))
          || (req.body.expected_weight !== undefined && Number(req.body.expected_weight) !== Number(stock.weight)))) {
      await t.rollback();
      return res.status(409).json({ error: 'رصيد الصنف اتغيّر من وقت ما فتحت الشاشة', code: 'STOCK_CHANGED', quantity: Number(stock.quantity), weight: Number(stock.weight) });
    }
    if (movement_type === 'إضافة') {
      await stock.update({ quantity: Number(stock.quantity) + Number(quantity), weight: Number(stock.weight) + Number(weight || 0) }, { transaction: t });
    } else if (movement_type === 'صرف') {
      await stock.update({ quantity: Number(stock.quantity) - Number(quantity), weight: Number(stock.weight) - Number(weight || 0) }, { transaction: t });
    } else {
      await stock.update({ quantity: Number(quantity), weight: Number(weight || 0) }, { transaction: t });
    }
    await t.commit();
    res.status(201).json(movement);
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/adjustments/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const old = await StockMovement.findByPk(req.params.id, { transaction: t });
    if (!old) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (await refuseClosed(res, t, old.date, req.body.date)) return;
    if (old.movement_type !== 'إضافة' && old.movement_type !== 'صرف') {
      await t.rollback();
      return res.status(400).json({ error: 'لا يمكن تعديل حركة "تعديل جرد" — سجّل حركة تعديل جرد جديدة بدلاً من ذلك' });
    }

    const { item_id, quantity, weight, movement_type } = req.body;
    const newStockable = await isStockableItem(item_id, t);
    const warehouse_id = newStockable ? req.body.warehouse_id : null;
    if (newStockable && !warehouse_id) { await t.rollback(); return res.status(400).json({ error: 'اختر المخزن' }); }

    // Reverse old movement effect on stock (only if it had touched a warehouse)
    if (old.warehouse_id) {
      const oldStock = await lockStock(old.item_id, old.warehouse_id, t);
      if (old.movement_type === 'إضافة') {
        await oldStock.update({ quantity: Number(oldStock.quantity) - Number(old.quantity), weight: Number(oldStock.weight) - Number(old.weight || 0) }, { transaction: t });
      } else if (old.movement_type === 'صرف') {
        await oldStock.update({ quantity: Number(oldStock.quantity) + Number(old.quantity), weight: Number(oldStock.weight) + Number(old.weight || 0) }, { transaction: t });
      }
    }

    // Update the movement record
    await old.update({ ...req.body, warehouse_id }, { transaction: t });

    if (!newStockable) { await t.commit(); return res.json(old); }

    // Apply new movement effect on stock
    const newStock = await lockStock(item_id, warehouse_id, t);
    if (movement_type === 'إضافة') {
      await newStock.update({ quantity: Number(newStock.quantity) + Number(quantity), weight: Number(newStock.weight) + Number(weight || 0) }, { transaction: t });
    } else if (movement_type === 'صرف') {
      await newStock.update({ quantity: Number(newStock.quantity) - Number(quantity), weight: Number(newStock.weight) - Number(weight || 0) }, { transaction: t });
    } else {
      await newStock.update({ quantity: Number(quantity), weight: Number(weight || 0) }, { transaction: t });
    }

    await t.commit();
    res.json(old);
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/adjustments/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const m = await StockMovement.findByPk(req.params.id, { transaction: t });
    if (!m) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (await refuseClosed(res, t, m.date)) return;
    if (m.movement_type !== 'إضافة' && m.movement_type !== 'صرف') {
      await t.rollback();
      return res.status(400).json({ error: 'لا يمكن حذف حركة "تعديل جرد" — سجّل حركة تعديل جرد جديدة بدلاً من ذلك' });
    }

    // Reverse stock effect before deleting (non-stock movements have no warehouse, nothing to reverse)
    if (m.warehouse_id) {
      const stock = await lockStock(m.item_id, m.warehouse_id, t);
      if (m.movement_type === 'إضافة') {
        await stock.update({ quantity: Number(stock.quantity) - Number(m.quantity), weight: Number(stock.weight) - Number(m.weight || 0) }, { transaction: t });
      } else if (m.movement_type === 'صرف') {
        await stock.update({ quantity: Number(stock.quantity) + Number(m.quantity), weight: Number(stock.weight) + Number(m.weight || 0) }, { transaction: t });
      }
    }

    await m.destroy({ transaction: t });
    await t.commit();
    res.json({ message: 'تم الحذف' });
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Item movements report
router.get('/movements/:itemId', async (req, res) => {
  try {
    const movements = await StockMovement.findAll({ where: { item_id: req.params.itemId }, include: [Warehouse], order: [['date', 'ASC'], ['id', 'ASC']] });

    // For "تركيب" movements the reference is just the assembly's numeric id -
    // look up the assembled item's name so it can be shown alongside it.
    const assemblyIds = [...new Set(movements.filter(m => m.movement_type === 'تركيب').map(m => m.reference))];
    let assemblyNameMap = {};
    if (assemblyIds.length) {
      const assemblies = await ItemAssembly.findAll({
        where: { id: assemblyIds },
        include: [{ model: Item, as: 'assembledItem', attributes: ['id', 'name'] }],
      });
      assemblyNameMap = Object.fromEntries(assemblies.map(a => [String(a.id), a.assembledItem?.name || '']));
    }

    res.json(movements.map(m => {
      const json = m.toJSON();
      if (m.movement_type === 'تركيب' && assemblyNameMap[m.reference]) {
        json.assembly_item_name = assemblyNameMap[m.reference];
      }
      return json;
    }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Stock balances (existing records only)
router.get('/balances', async (req, res) => {
  try {
    res.json(await Stock.findAll({ include: [{ model: Item, attributes: ['id', 'code', 'name', 'unit'] }, { model: Warehouse, attributes: ['id', 'name'] }] }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// All items with stock per warehouse (includes items with zero stock)
router.get('/items-stock', async (req, res) => {
  try {
    const [items, stockRecords, warehouses] = await Promise.all([
      Item.findAll({ where: { is_stockable: true }, attributes: ['id', 'code', 'name', 'unit', 'reorder_level', 'purchase_price', 'sale_price', 'width', 'category_id', 'type_id'], include: [{ model: Category, attributes: ['id', 'name'] }, { model: ItemType, attributes: ['id', 'name'] }], order: [['code', 'ASC']] }),
      Stock.findAll({ include: [{ model: Warehouse, attributes: ['id', 'name'] }] }),
      Warehouse.findAll({ attributes: ['id', 'name'] }),
    ]);
    // Map: item_id -> warehouse_id -> stock record
    const stockMap = {};
    stockRecords.forEach(s => {
      if (!stockMap[s.item_id]) stockMap[s.item_id] = {};
      stockMap[s.item_id][s.warehouse_id] = s;
    });
    // Build result: one row per item (total across all warehouses) + per warehouse breakdown
    const result = items.map(item => {
      const itemStocks = warehouses.map(wh => {
        const s = stockMap[item.id]?.[wh.id];
        return { warehouse_id: wh.id, warehouse_name: wh.name, quantity: s ? Number(s.quantity) : 0, weight: s ? Number(s.weight || 0) : 0 };
      }).filter(s => s.quantity !== 0 || s.weight !== 0); // skip warehouses with no stock
      const totalQty = itemStocks.reduce((sum, s) => sum + s.quantity, 0);
      const totalWeight = itemStocks.reduce((sum, s) => sum + s.weight, 0);
      return { item_id: item.id, item_code: item.code, item_name: item.name, unit: item.unit, reorder_level: item.reorder_level, purchase_price: item.purchase_price, sale_price: item.sale_price, width: item.width, category_name: item.Category?.name || null, type_name: item.ItemType?.name || null, total_quantity: totalQty, total_weight: totalWeight, warehouses: itemStocks };
    });
    res.json(result);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Warehouse Transfers
router.get('/transfers', async (req, res) => {
  try {
    res.json(await WarehouseTransfer.findAll({
      include: [{ model: Warehouse, as: 'fromWarehouse', attributes: ['id', 'name'] }, { model: Warehouse, as: 'toWarehouse', attributes: ['id', 'name'] }, { model: WarehouseTransferItem, as: 'items', include: [{ model: Item, attributes: ['id', 'code', 'name'] }] }],
      order: [['id', 'DESC']],
    }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/transfers', async (req, res) => {
  const t = await writeTransaction();
  try {
    const { items, ...data } = req.body;
    if (await refuseClosed(res, t, data.date)) return;
    const nonStock = await nonStockItemError((items || []).map(i => i.item_id), t);
    if (nonStock) { await t.rollback(); return res.status(400).json({ error: nonStock }); }
    const transfer = await WarehouseTransfer.create(data, { transaction: t });
    if (items?.length) await WarehouseTransferItem.bulkCreate(items.map(i => ({ ...i, transfer_id: transfer.id })), { transaction: t });
    await t.commit();
    res.status(201).json(await WarehouseTransfer.findByPk(transfer.id, { include: [{ model: WarehouseTransferItem, as: 'items' }] }));
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// A transfer that was never confirmed has moved nothing, so it can be removed - also one left from a year that
// was closed before it was confirmed (it could never be confirmed after that).
router.delete('/transfers/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const transfer = await WarehouseTransfer.findByPk(req.params.id, { transaction: t, lock: t.LOCK.UPDATE });
    if (!transfer) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (transfer.status === 'confirmed') { await t.rollback(); return res.status(400).json({ error: 'لا يمكن حذف تحويل مؤكد' }); }
    await WarehouseTransferItem.destroy({ where: { transfer_id: transfer.id }, transaction: t });
    await transfer.destroy({ transaction: t });
    await t.commit();
    res.json({ message: 'تم الحذف' });
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/transfers/:id/confirm', async (req, res) => {
  const t = await writeTransaction();
  try {
    const transfer = await WarehouseTransfer.findByPk(req.params.id, {
      include: [
        { model: WarehouseTransferItem, as: 'items' },
        { model: Warehouse, as: 'fromWarehouse' },
        { model: Warehouse, as: 'toWarehouse' },
      ],
      transaction: t, lock: t.LOCK.UPDATE,
    });
    if (!transfer) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (transfer.status === 'confirmed') { await t.rollback(); return res.status(400).json({ error: 'التحويل مؤكد مسبقاً' }); }
    if (await refuseClosed(res, t, transfer.date)) return;

    // No stock check on purpose: a transfer is often entered before the receipt that
    // feeds the source warehouse, so its balance (kg or count) is allowed to go negative.

    for (const item of transfer.items) {
      const fromStock = await lockStock(item.item_id, transfer.from_warehouse_id, t);
      const toStock = await lockStock(item.item_id, transfer.to_warehouse_id, t);
      await fromStock.update({ quantity: Number(fromStock.quantity) - Number(item.quantity), weight: Number(fromStock.weight) - Number(item.weight || 0) }, { transaction: t });
      await toStock.update({ quantity: Number(toStock.quantity) + Number(item.quantity), weight: Number(toStock.weight) + Number(item.weight || 0) }, { transaction: t });

      await StockMovement.create({
        item_id: item.item_id, warehouse_id: transfer.from_warehouse_id,
        movement_type: 'تحويل خارج', quantity: item.quantity, weight: item.weight || 0,
        date: transfer.date, description: `تحويل إلى مخزن ${transfer.toWarehouse?.name || transfer.to_warehouse_id}`, reference: String(transfer.id),
      }, { transaction: t });
      await StockMovement.create({
        item_id: item.item_id, warehouse_id: transfer.to_warehouse_id,
        movement_type: 'تحويل داخل', quantity: item.quantity, weight: item.weight || 0,
        date: transfer.date, description: `تحويل من مخزن ${transfer.fromWarehouse?.name || transfer.from_warehouse_id}`, reference: String(transfer.id),
      }, { transaction: t });
    }
    await transfer.update({ status: 'confirmed' }, { transaction: t });
    await t.commit();
    res.json({ message: 'تم التأكيد' });
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Item Assembly
//
// A component line with is_expense is an "extra expenses" line: quantity x price
// is added to the assembled item's cost, and nothing else - no stock check, no
// stock movement, and it adds nothing to the produced quantity.
const stockComponents = (components) => (components || []).filter(c => !c.is_expense);
const toComponentRow = (c, assemblyId) => (c.is_expense
  ? { is_expense: true, quantity: c.quantity, price: c.price, weight: 0, item_id: null, warehouse_id: null, assembly_id: assemblyId }
  : { ...c, is_expense: false, price: 0, assembly_id: assemblyId });
const expenseError = (components) => ((components || []).some(c => c.is_expense && !(Number(c.quantity) > 0 && Number(c.price) > 0))
  ? 'أدخل كمية وسعر المصاريف الإضافية' : null);

router.get('/assemblies', async (req, res) => {
  try {
    const include = [
      { model: Item, as: 'assembledItem', attributes: ['id', 'code', 'name'] },
      Warehouse,
      { model: Warehouse, as: 'outputWarehouse' },
      { model: ItemAssemblyComponent, as: 'components', include: [{ model: Item, attributes: ['id', 'code', 'name'] }, Warehouse] },
    ];
    if (wantsPage(req)) {
      const where = dateRange(req, {});
      const { assembled } = req.query;
      const page = await listPage(req, {
        Model: ItemAssembly, where, include, order: [['id', 'DESC']],
        idInclude: assembled ? [{ model: Item, as: 'assembledItem', attributes: [], required: true, where: { name: String(assembled) } }] : [],
      });
      // the choices of the "assembled item" header filter, from every assembly and not only this page
      const [names] = await sequelize.query(
        `SELECT DISTINCT i.name FROM item_assemblies a JOIN items i ON i.id = a.assembled_item_id ${req.query.from ? 'WHERE a.date >= :from ' : ''}ORDER BY i.name`,
        { replacements: { from: String(req.query.from || '') } });
      return res.json({ ...page, summary: { assembled: names.map(n => n.name) } });
    }
    res.json(await ItemAssembly.findAll({ include, order: [['id', 'DESC']] }));
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/assemblies', async (req, res) => {
  const t = await writeTransaction();
  try {
    if (await refuseClosed(res, t, req.body.date)) return;
    const { components, ...data } = req.body;
    const outputWarehouseId = data.output_warehouse_id || data.warehouse_id;

    const expErr = expenseError(components);
    if (expErr) { await t.rollback(); return res.status(400).json({ error: expErr }); }
    const nonStock = await nonStockItemError([data.assembled_item_id, ...stockComponents(components).map(c => c.item_id)], t);
    if (nonStock) { await t.rollback(); return res.status(400).json({ error: nonStock }); }

    // Each component can be issued from its own warehouse; fall back to the
    // assembly-level warehouse_id for older clients that don't send one.
    const componentWarehouseId = (c) => c.warehouse_id || data.warehouse_id;

    // No stock check on purpose: a component is often issued before its receipt has
    // been entered, so the balance (kg or count) is allowed to go negative.

    const assembly = await ItemAssembly.create(data, { transaction: t });
    if (components?.length) await ItemAssemblyComponent.bulkCreate(components.map(c => toComponentRow(c, assembly.id)), { transaction: t });

    // Consume components, each from its own warehouse
    for (const c of stockComponents(components)) {
      const whId = componentWarehouseId(c);
      const stock = await lockStock(c.item_id, whId, t);
      await stock.update({ quantity: Number(stock.quantity) - Number(c.quantity || 0), weight: Number(stock.weight || 0) - Number(c.weight || 0) }, { transaction: t });
      await StockMovement.create({
        item_id: c.item_id, warehouse_id: whId, movement_type: 'تركيب',
        quantity: c.quantity, weight: c.weight || 0, date: data.date,
        description: `مكون تركيب صنف رقم ${assembly.id}`, reference: String(assembly.id),
      }, { transaction: t });
    }

    // Add the assembled item to the output warehouse
    const assembledStock = await lockStock(data.assembled_item_id, outputWarehouseId, t);
    await assembledStock.update({ quantity: Number(assembledStock.quantity) + Number(data.assembled_qty || 0), weight: Number(assembledStock.weight || 0) + Number(data.assembled_weight || 0) }, { transaction: t });
    await StockMovement.create({
      item_id: data.assembled_item_id, warehouse_id: outputWarehouseId, movement_type: 'تركيب',
      quantity: data.assembled_qty, weight: data.assembled_weight || 0, date: data.date,
      description: `ناتج تركيب رقم ${assembly.id}`, reference: String(assembly.id),
    }, { transaction: t });

    await updateAssembledItemCost(data, components, t);

    await t.commit();
    res.status(201).json(await ItemAssembly.findByPk(assembly.id, { include: [{ model: ItemAssemblyComponent, as: 'components' }] }));
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Roll up the assembled item's purchase price from what each component is
// actually priced at right now, per unit of the produced output (weight if
// the output is weight-tracked, otherwise quantity) - the same per-unit
// effective-cost pattern used elsewhere (e.g. sale_price at delivery time).
async function updateAssembledItemCost(data, components, t) {
  const outputUnit = Number(data.assembled_weight || 0) > 0 ? Number(data.assembled_weight) : Number(data.assembled_qty || 0);
  if (outputUnit <= 0) return;
  let totalCost = 0;
  for (const c of (components || [])) {
    if (c.is_expense) { totalCost += Number(c.quantity || 0) * Number(c.price || 0); continue; }
    const compItem = await Item.findByPk(c.item_id, { transaction: t });
    const compUnit = Number(c.weight || 0) !== 0 ? Number(c.weight) : Number(c.quantity || 0);
    totalCost += compUnit * Number(compItem?.purchase_price || 0);
  }
  const unitCost = Math.round((totalCost / outputUnit) * 100) / 100;
  await Item.update({ purchase_price: unitCost }, { where: { id: data.assembled_item_id }, transaction: t });
}

// Reverse an assembly's stock effect: give back the components, take back the produced item
async function reverseAssembly(assembly, components, t) {
  const outputWarehouseId = assembly.output_warehouse_id || assembly.warehouse_id;
  for (const c of stockComponents(components)) {
    const whId = c.warehouse_id || assembly.warehouse_id;
    const stock = await lockStock(c.item_id, whId, t);
    await stock.update({ quantity: Number(stock.quantity) + Number(c.quantity || 0), weight: Number(stock.weight || 0) + Number(c.weight || 0) }, { transaction: t });
  }
  const assembledStock = await lockStock(assembly.assembled_item_id, outputWarehouseId, t);
  await assembledStock.update({ quantity: Number(assembledStock.quantity) - Number(assembly.assembled_qty || 0), weight: Number(assembledStock.weight || 0) - Number(assembly.assembled_weight || 0) }, { transaction: t });
}

router.put('/assemblies/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const assembly = await ItemAssembly.findByPk(req.params.id, { include: [{ model: ItemAssemblyComponent, as: 'components' }], transaction: t });
    if (!assembly) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (await refuseClosed(res, t, assembly.date, req.body && req.body.date)) return;

    // Reverse the old effect first
    await reverseAssembly(assembly, assembly.components || [], t);

    const { components, ...data } = req.body;
    const outputWarehouseId = data.output_warehouse_id || data.warehouse_id;
    const componentWarehouseId = (c) => c.warehouse_id || data.warehouse_id;

    const expErr = expenseError(components);
    if (expErr) { await t.rollback(); return res.status(400).json({ error: expErr }); }
    const nonStock = await nonStockItemError([data.assembled_item_id, ...stockComponents(components).map(c => c.item_id)], t);
    if (nonStock) { await t.rollback(); return res.status(400).json({ error: nonStock }); }

    // No stock check on purpose: a component is often issued before its receipt has
    // been entered, so the balance (kg or count) is allowed to go negative.

    await assembly.update(data, { transaction: t });
    await ItemAssemblyComponent.destroy({ where: { assembly_id: assembly.id }, transaction: t });
    if (components?.length) await ItemAssemblyComponent.bulkCreate(components.map(c => toComponentRow(c, assembly.id)), { transaction: t });

    // The movement log for this assembly should reflect its current state only -
    // drop the old entries instead of stacking new ones on top of them.
    await StockMovement.destroy({ where: { reference: String(assembly.id), movement_type: 'تركيب' }, transaction: t });

    for (const c of stockComponents(components)) {
      const whId = componentWarehouseId(c);
      const stock = await lockStock(c.item_id, whId, t);
      await stock.update({ quantity: Number(stock.quantity) - Number(c.quantity || 0), weight: Number(stock.weight || 0) - Number(c.weight || 0) }, { transaction: t });
      await StockMovement.create({
        item_id: c.item_id, warehouse_id: whId, movement_type: 'تركيب',
        quantity: c.quantity, weight: c.weight || 0, date: data.date,
        description: `مكون تركيب صنف رقم ${assembly.id}`, reference: String(assembly.id),
      }, { transaction: t });
    }

    const assembledStock = await lockStock(data.assembled_item_id, outputWarehouseId, t);
    await assembledStock.update({ quantity: Number(assembledStock.quantity) + Number(data.assembled_qty || 0), weight: Number(assembledStock.weight || 0) + Number(data.assembled_weight || 0) }, { transaction: t });
    await StockMovement.create({
      item_id: data.assembled_item_id, warehouse_id: outputWarehouseId, movement_type: 'تركيب',
      quantity: data.assembled_qty, weight: data.assembled_weight || 0, date: data.date,
      description: `ناتج تركيب رقم ${assembly.id}`, reference: String(assembly.id),
    }, { transaction: t });

    await updateAssembledItemCost(data, components, t);

    await t.commit();
    res.json(await ItemAssembly.findByPk(assembly.id, { include: [{ model: ItemAssemblyComponent, as: 'components' }] }));
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/assemblies/:id', async (req, res) => {
  const t = await writeTransaction();
  try {
    const assembly = await ItemAssembly.findByPk(req.params.id, { include: [{ model: ItemAssemblyComponent, as: 'components' }], transaction: t });
    if (!assembly) { await t.rollback(); return res.status(404).json({ error: 'غير موجود' }); }
    if (await refuseClosed(res, t, assembly.date, req.body && req.body.date)) return;

    await reverseAssembly(assembly, assembly.components || [], t);
    await StockMovement.destroy({ where: { reference: String(assembly.id), movement_type: 'تركيب' }, transaction: t });
    await ItemAssemblyComponent.destroy({ where: { assembly_id: assembly.id }, transaction: t });
    await assembly.destroy({ transaction: t });

    await t.commit();
    res.json({ message: 'تم الحذف' });
  } catch (err) { if (!t.finished) await t.rollback(); res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
