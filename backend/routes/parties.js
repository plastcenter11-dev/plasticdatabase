'use strict';

// A party that is both a customer and a supplier (we sell to him and buy from him). He keeps one record in each list
// (so every sales and purchase screen works as before) and the two are linked: customers.supplier_id points to the
// supplier record. The linked pair is shown as one account in the statement screen, with the net balance between us.
//
// Mounted under /api/parties for users who may use both the customers and the suppliers module (see app.js).

const router = require('express').Router();
const { Customer, Supplier, sequelize } = require('../models');
const { combinedStatement } = require('../utils/partyStatements');
const { describeError, errorStatus } = require('../utils/errors');

const notFound = (what) => Object.assign(new Error(`${what} غير موجود`), { status: 404 });
const conflict = (msg) => Object.assign(new Error(msg), { status: 409 });

// the supplier record linked to a customer, or null (a link to a deleted supplier counts as no link)
const linkedSupplier = async (customer) => (customer.supplier_id ? Supplier.findByPk(customer.supplier_id) : null);

// customer -> also a supplier: creates the supplier record (same name, phone, address) and links it
router.post('/customer/:id/make-supplier', async (req, res) => {
  try {
    const customer = await Customer.findByPk(req.params.id);
    if (!customer) throw notFound('العميل');
    if (await linkedSupplier(customer)) throw conflict('العميل ده مرتبط بمورد بالفعل');
    const supplier = await sequelize.transaction(async (transaction) => {
      const s = await Supplier.create({ name: customer.name, phone: customer.phone || '', address: customer.address || '' }, { transaction });
      await customer.update({ supplier_id: s.id }, { transaction });
      return s;
    });
    res.status(201).json({ customer_id: customer.id, supplier_id: supplier.id });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// supplier -> also a customer: creates the customer record and links it
router.post('/supplier/:id/make-customer', async (req, res) => {
  try {
    const supplier = await Supplier.findByPk(req.params.id);
    if (!supplier) throw notFound('المورد');
    if (await Customer.findOne({ where: { supplier_id: supplier.id } })) throw conflict('المورد ده مرتبط بعميل بالفعل');
    const customer = await Customer.create({ name: supplier.name, phone: supplier.phone || '', address: supplier.address || '', supplier_id: supplier.id });
    res.status(201).json({ customer_id: customer.id, supplier_id: supplier.id });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// undo the link; both records and all their documents stay as they are
router.post('/customer/:id/unlink', async (req, res) => {
  try {
    const customer = await Customer.findByPk(req.params.id);
    if (!customer) throw notFound('العميل');
    await customer.update({ supplier_id: null });
    res.json({ message: 'تم فك الربط' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// the combined statement of a linked party, by its customer id
router.get('/customer/:id/statement', async (req, res) => {
  try {
    const customer = await Customer.findByPk(req.params.id);
    if (!customer) throw notFound('العميل');
    const supplier = await linkedSupplier(customer);
    if (!supplier) throw notFound('المورد المرتبط');
    const { rows, summary } = await combinedStatement(customer.id, supplier.id, req.query.from, req.query.to);
    res.json({ customer: { id: customer.id, name: customer.name }, supplier: { id: supplier.id, name: supplier.name }, rows, summary });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
