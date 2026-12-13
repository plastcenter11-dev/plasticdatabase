const router = require('express').Router();
const { describeError, errorStatus } = require('../utils/errors');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const os = require('os');

const { dumpToFile, restoreDatabase } = require('../utils/dbDump');

const upload = multer({ dest: os.tmpdir() });
const { User, Employee, FinancialYear, OpeningBalance, Settings, Customer, Supplier, Stock,
  Item, Category, ItemType, Warehouse, SalesOrder, SalesOrderItem, DeliveryNote, DeliveryNoteItem,
  SalesInvoice, SalesInvoiceItem, PurchaseInvoice, PurchaseInvoiceItem,
  SalesReturn, SalesReturnItem, PurchaseReturn, PurchaseReturnItem,
  CashReceipt, CashPayment, Check, Expense, OtherIncome,
  StockMovement, WarehouseTransfer, WarehouseTransferItem, ItemAssembly, ItemAssemblyComponent,
} = require('../models');
const { adminPower, hasAdminPower, ADMIN_POWERS, hasPermission } = require('../middleware/auth');
const { clean } = require('../utils/clean');
const { openingBalanceError } = require('../utils/openingBalanceLock');

// Users (admin only — user accounts and permissions must not be viewable/editable by non-admins)
router.get('/users', adminPower('users'), async (req, res) => {
  try { res.json(await User.findAll({ attributes: { exclude: ['password'] }, order: [['id', 'ASC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// only these fields can be set from outside; the rest (ids, timestamps, the password stamp) are the server's
const USER_FIELDS = ['username', 'password', 'role', 'permissions', 'is_active'];
const pickUser = (body) => Object.fromEntries(USER_FIELDS.filter(k => body && body[k] !== undefined).map(k => [k, body[k]]));
const { MIN_PASSWORD } = require('./auth');

// An admin account's permissions hold only { admin_deny: [powers taken away] }; any other account has none of that.
const cleanPerms = (role, perms) => {
  const p = perms && typeof perms === 'object' && !Array.isArray(perms) ? { ...perms } : {};
  if (role === 'admin') {
    const deny = Array.isArray(p.admin_deny) ? [...new Set(p.admin_deny.filter(x => ADMIN_POWERS.includes(x)))] : [];
    return deny.length ? { admin_deny: deny } : {};
  }
  delete p.admin_deny;
  return p;
};
const denyOf = (u) => (u?.role === 'admin' && Array.isArray(u.permissions?.admin_deny) ? u.permissions.admin_deny : []);
// the account can run the users screen (an "owner"): the system must always keep one that is active
const isOwner = (u) => !!u && u.is_active !== false && u.role === 'admin' && !denyOf(u).includes('users');
// An admin manages only accounts with no more power than their own: everything they lack, the other lacks too.
const outranked = (actor, target) => target?.role === 'admin' && denyOf(actor).some(p => !denyOf(target).includes(p));
router.post('/users', adminPower('users'), async (req, res) => {
  try {
    const data = pickUser(req.body);
    if (typeof data.password !== 'string' || data.password.length < MIN_PASSWORD) return res.status(400).json({ error: `كلمة المرور لازم تكون ${MIN_PASSWORD} حروف على الأقل` });
    data.permissions = cleanPerms(data.role || 'user', data.permissions);
    // nobody can create an account with more power than their own
    if (outranked(req.user, { role: data.role, permissions: data.permissions })) return res.status(403).json({ error: 'لا يمكنك إنشاء حساب بصلاحيات أكبر من صلاحياتك' });
    data.password = await bcrypt.hash(data.password, 10);
    const user = await User.create(data);
    const { password, ...safe } = user.toJSON();
    res.status(201).json(safe);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/users/:id', adminPower('users'), async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'غير موجود' });
    const data = pickUser(req.body);
    // an admin cannot lock themselves out by switching their own account off or demoting it
    if (user.id === req.user.id && (data.is_active === false || (data.role && data.role !== 'admin'))) {
      return res.status(400).json({ error: 'لا يمكنك إيقاف حسابك أو تغيير صلاحيته' });
    }
    const after = { ...user.toJSON(), ...data, permissions: cleanPerms(data.role || user.role, data.permissions !== undefined ? data.permissions : user.permissions) };
    if (data.permissions !== undefined || data.role) data.permissions = after.permissions;
    if (user.id === req.user.id) {
      // one's own powers are not changed from one's own account
      if (JSON.stringify([...denyOf(after)].sort()) !== JSON.stringify([...denyOf(user)].sort())) return res.status(400).json({ error: 'لا يمكنك تغيير صلاحيات حسابك الإدارية' });
    } else if (outranked(req.user, user) || outranked(req.user, after)) {
      return res.status(403).json({ error: 'هذا الحساب بصلاحيات أكبر من صلاحياتك' });
    }
    // the system keeps at least one active admin who can manage users
    if (isOwner(user) && !isOwner(after)) {
      const others = (await User.findAll()).filter(u => u.id !== user.id && isOwner(u.toJSON()));
      if (!others.length) return res.status(400).json({ error: 'لازم يفضل مسؤول واحد على الأقل بصلاحية إدارة المستخدمين' });
    }
    if (data.password) {
      if (typeof data.password !== 'string' || data.password.length < MIN_PASSWORD) return res.status(400).json({ error: `كلمة المرور لازم تكون ${MIN_PASSWORD} حروف على الأقل` });
      data.password = await bcrypt.hash(data.password, 10);
      data.password_changed_at = new Date();
    } else delete data.password;
    await user.update(data);
    const { password, ...safe } = user.toJSON();
    res.json(safe);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/users/:id', adminPower('users'), async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user) return res.status(404).json({ error: 'غير موجود' });
    if (user.id === req.user.id) return res.status(400).json({ error: 'لا يمكنك حذف حسابك' });
    if (outranked(req.user, user)) return res.status(403).json({ error: 'هذا الحساب بصلاحيات أكبر من صلاحياتك' });
    if (isOwner(user) && !(await User.findAll()).some(u => u.id !== user.id && isOwner(u.toJSON()))) {
      return res.status(400).json({ error: 'لازم يفضل مسؤول واحد على الأقل بصلاحية إدارة المستخدمين' });
    }
    await user.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Employees
router.get('/employees', async (req, res) => {
  try { res.json(await Employee.findAll({ order: [['id', 'DESC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/employees', async (req, res) => {
  try { res.status(201).json(await Employee.create(clean(Employee, req.body))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/employees/:id', async (req, res) => {
  try {
    const e = await Employee.findByPk(req.params.id);
    if (!e) return res.status(404).json({ error: 'غير موجود' });
    await e.update(clean(Employee, req.body));
    res.json(e);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/employees/:id', async (req, res) => {
  try {
    const e = await Employee.findByPk(req.params.id);
    if (!e) return res.status(404).json({ error: 'غير موجود' });
    // an employee tied to invoices (rep/commission) is kept for history: deactivate instead
    if (await require('../models').SalesInvoice.count({ where: { employee_id: e.id } }) > 0) {
      return res.status(400).json({ error: 'لا يمكن حذف هذا الموظف لأن له فواتير مسجلة - يمكنك إلغاء تنشيطه بدلاً من حذفه' });
    }
    await e.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Financial Years
router.get('/financial-years', async (req, res) => {
  try { res.json(await FinancialYear.findAll({ order: [['start_date', 'ASC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// an admin account can have adding a year taken away (year_create); other accounts need the screen's 'create' permission (app.js)
const canCreateYear = (req, res, next) => (req.user?.role === 'admin' && !hasAdminPower(req.user, 'year_create')
  ? res.status(403).json({ error: 'ليس لديك صلاحية لإضافة سنة مالية' }) : next());
router.post('/financial-years', canCreateYear, async (req, res) => {
  // a year is never created already closed or active: closing and activating have their own routes
  try { res.status(201).json(await FinancialYear.create(clean(FinancialYear, req.body, ['is_closed', 'is_active']))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/financial-years/:id', async (req, res) => {
  try {
    const y = await FinancialYear.findByPk(req.params.id);
    if (!y) return res.status(404).json({ error: 'غير موجود' });
    // a closed year (its dates are the limits of the lock) is changed by the admin only, and the body can
    // never close, open or activate a year: those have their own routes
    if (y.is_closed && !hasAdminPower(req.user, 'year_edit_closed')) return res.status(403).json({ error: 'السنة مقفولة: التعديل عليها للمسؤول فقط' });
    await y.update(clean(FinancialYear, req.body, ['is_closed', 'is_active']));
    res.json(y);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/financial-years/:id/activate', async (req, res) => {
  try {
    const y = await FinancialYear.findByPk(req.params.id);
    if (!y) return res.status(404).json({ error: 'غير موجود' });
    if (y.is_closed) return res.status(400).json({ error: 'السنة مقفولة: لا يمكن تنشيطها' });
    await FinancialYear.sequelize.transaction(async (transaction) => {
      await FinancialYear.update({ is_active: false }, { where: {}, transaction });
      await y.update({ is_active: true }, { transaction });
    });
    res.json({ message: 'تم التنشيط' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/financial-years/:id/close', adminPower('year_close'), async (req, res) => {
  try {
    const { next_year_id } = req.body;
    const current = await FinancialYear.findByPk(req.params.id);
    const next = await FinancialYear.findByPk(next_year_id);
    if (!current || !next) return res.status(404).json({ error: 'سنة غير موجودة' });
    if (current.is_closed) return res.status(400).json({ error: `السنة "${current.name}" مقفولة بالفعل` });
    // closing a year closes everything up to its last day, so only a year that ends later stays open
    if (next.is_closed || String(next.end_date) <= String(current.end_date)) {
      return res.status(400).json({ error: `اختر سنة مفتوحة بعد "${current.name}": السنة "${next.name}" مقفولة أو هتتقفل مع الإقفال ده` });
    }

    // Customer/supplier balances are a continuous running total (all posted
    // invoices/returns/receipts/payments/checks ever, plus each party's
    // one-time opening balance) - it already carries forward correctly on
    // its own. Closing a year does NOT insert a fresh opening-balance
    // snapshot here: doing so would double-count everything that snapshot
    // was computed from, since the running total keeps summing the same
    // history anyway. Closing only locks the year's documents (enforced via
    // closedYearError on every financial document route) and switches which
    // year is "active" for new documents.
    await FinancialYear.sequelize.transaction(async (transaction) => {
      await current.update({ is_active: false, is_closed: true }, { transaction });
      await next.update({ is_active: true }, { transaction });
    });
    res.json({ message: `تم إقفال ${current.name} وتنشيط ${next.name}` });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/financial-years/:id/reopen', adminPower('year_close'), async (req, res) => {
  try {
    const y = await FinancialYear.findByPk(req.params.id);
    if (!y) return res.status(404).json({ error: 'غير موجود' });
    await y.update({ is_closed: false });
    res.json({ message: `تم إعادة فتح ${y.name}` });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/financial-years/:id', async (req, res) => {
  try {
    const y = await FinancialYear.findByPk(req.params.id);
    if (!y) return res.status(404).json({ error: 'غير موجود' });
    if (y.is_active) return res.status(400).json({ error: 'لا يمكن حذف السنة النشطة' });
    if (y.is_closed) return res.status(400).json({ error: 'لا يمكن حذف سنة مقفولة — أعد فتحها أولاً (للمسؤول)' });
    await y.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Opening Balances
router.get('/opening-balances', async (req, res) => {
  try { res.json(await OpeningBalance.findAll({ include: [FinancialYear], order: [['id', 'DESC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/opening-balances', async (req, res) => {
  try {
    const data = clean(OpeningBalance, req.body);
    const locked = await openingBalanceError(data);
    if (locked) return res.status(400).json({ error: locked });
    res.status(201).json(await OpeningBalance.create(data));
  }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/opening-balances/:id', async (req, res) => {
  try {
    const ob = await OpeningBalance.findByPk(req.params.id);
    if (!ob) return res.status(404).json({ error: 'غير موجود' });
    const locked = await openingBalanceError(ob);
    if (locked) return res.status(400).json({ error: locked });
    await ob.destroy();
    res.json({ message: 'تم الحذف' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Settings
// Who may touch which setting. The admin: everything. Others: only what they were given a permission for -
// «options» (the switches and the company details printed on documents) and «record_protection» (the date up to
// which documents are locked). Every other key (e.g. the backup copy folder) is the admin's alone.
const settingModule = (key) => (key === 'protect_until' ? 'record_protection' : /^(opt_|company_)/.test(key) ? 'options' : null);
const mayAccess = (user, key, action) => {
  if (user?.role === 'admin') return true;
  const mod = settingModule(key);
  return !!mod && hasPermission(user, mod, action);
};

router.get('/settings', async (req, res) => {
  try {
    const admin = req.user?.role === 'admin';
    // the old, never-used "settings" permission keeps meaning "may look at the options"
    const legacy = hasPermission(req.user, 'settings', 'view');
    const settings = await Settings.findAll();
    const obj = {};
    settings.forEach(s => { if (admin || (legacy && settingModule(s.key)) || mayAccess(req.user, s.key, 'view')) obj[s.key] = s.value; });
    if (!admin && !Object.keys(obj).length && !legacy && !hasPermission(req.user, 'options', 'view') && !hasPermission(req.user, 'record_protection', 'view')) {
      return res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
    }
    res.json(obj);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/settings', async (req, res) => {
  try {
    const entries = Object.entries(req.body || {});
    // all or nothing: one key the user may not change refuses the whole request (and an empty request is no request)
    if ((req.user?.role !== 'admin' && !entries.length) || entries.some(([key]) => !mayAccess(req.user, key, 'edit'))) return res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
    for (const [key, value] of entries) {
      await Settings.upsert({ key, value });
    }
    res.json({ message: 'تم الحفظ' });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Categories
router.get('/categories', async (req, res) => {
  try { res.json(await require('../models').Category.findAll({ order: [['id', 'ASC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/categories', async (req, res) => {
  try { res.status(201).json(await require('../models').Category.create(clean(require('../models').Category, req.body))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/categories/:id', async (req, res) => {
  try {
    const c = await require('../models').Category.findByPk(req.params.id);
    if (!c) return res.status(404).json({ error: 'غير موجود' });
    await c.update(clean(require("../models").Category, req.body));
    res.json(c);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/categories/:id', async (req, res) => {
  try { await require('../models').Category.destroy({ where: { id: req.params.id } }); res.json({ message: 'تم الحذف' }); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.get('/item-types', async (req, res) => {
  try { res.json(await ItemType.findAll({ order: [['id', 'ASC']] })); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.post('/item-types', async (req, res) => {
  try { res.status(201).json(await ItemType.create(clean(ItemType, req.body))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/item-types/:id', async (req, res) => {
  try {
    const t = await ItemType.findByPk(req.params.id);
    if (!t) return res.status(404).json({ error: 'غير موجود' });
    await t.update(clean(ItemType, req.body));
    res.json(t);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.delete('/item-types/:id', async (req, res) => {
  try { await ItemType.destroy({ where: { id: req.params.id } }); res.json({ message: 'تم الحذف' }); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// Restore — import .sql file via mysql
// Second copy of the daily backup (a USB drive, a synced cloud folder, a network share), picked
// from inside the program. The place is saved in Settings; the daily job (scripts/backup.js)
// reads it and records how its last copy went.
const backupCopy = require('../utils/backupCopy');
const { backupStatus } = require('../utils/backupStatus');

// is the daily backup working? (the dashboard shows a warning to the admin when it is not)
router.get('/backup/status', adminPower('backup'), (req, res) => {
  try { res.json(backupStatus(path.join(__dirname, '..', '..', 'database'))); }
  catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});
const readSetting = async (key) => (await Settings.findOne({ where: { key } }))?.value || '';

router.get('/backup/copy', adminPower('backup'), async (req, res) => {
  try {
    const saved = await readSetting(backupCopy.KEY_DIR);
    const fromEnv = (process.env.BACKUP_COPY_DIR || '').trim();
    const dir = saved || fromEnv;
    let last = null;
    try { last = JSON.parse(await readSetting(backupCopy.KEY_LAST) || 'null'); } catch { last = null; }
    res.json({ dir, source: saved ? 'setting' : (fromEnv ? 'env' : 'none'), check: dir ? backupCopy.checkFolder(dir) : null, last });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

router.put('/backup/copy', adminPower('backup'), async (req, res) => {
  try {
    const dir = String(req.body?.dir || '').trim();
    if (dir) {
      const check = backupCopy.checkFolder(dir);
      if (!check.ok) return res.status(400).json({ error: check.message });
    }
    await Settings.upsert({ key: backupCopy.KEY_DIR, value: dir });
    res.json({ dir, check: dir ? backupCopy.checkFolder(dir) : null });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

// folders (never files) of a path for the folder picker; no path = the drives
router.get('/backup/browse', adminPower('backup'), (req, res) => {
  try { res.json(backupCopy.browse(req.query.path)); }
  catch { res.status(400).json({ error: 'لا يمكن فتح هذا المكان' }); }
});

// take a backup now (same script as the daily job), including the second copy
router.post('/backup/run', adminPower('backup'), (req, res) => {
  const { spawn } = require('child_process');
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'backup.js')], { cwd: path.join(__dirname, '..') });
  let output = '';
  child.stdout.on('data', d => { output += d; });
  child.stderr.on('data', d => { output += d; });
  child.on('error', err => res.status(500).json({ error: err.message }));
  child.on('close', code => res.json({ ok: code === 0, output: output.trim() }));
});

router.post('/backup/restore', adminPower('backup'), upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'لم يتم رفع أي ملف' });
  try {
    const safety = await restoreDatabase(req.file.path);
    res.json({ message: 'تم استعادة قاعدة البيانات بنجاح', safety_copy: path.basename(safety) });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.status ? err.message : describeError(err) });
  } finally {
    fs.unlink(req.file.path, () => {});
  }
});

// Backup — SQL dump via mysqldump
router.get('/backup/sql', adminPower('backup'), async (req, res) => {
  const date = new Date().toISOString().split('T')[0];
  // made completely first: a dump that fails half way must never reach the user as a "downloaded backup"
  const file = path.join(os.tmpdir(), `pdb-download-${process.pid}-${Date.now()}.sql`);
  try {
    await dumpToFile(file);
    res.download(file, `plasticdb-backup-${date}.sql`, () => fs.unlink(file, () => {}));
  } catch (err) {
    fs.unlink(file, () => {});
    console.error('Backup download failed:', err.message);
    res.status(500).json({ error: 'تعذر عمل النسخة الاحتياطية — لم يتم تحميل أي ملف' });
  }
});

// Backup — export all tables as JSON
router.get('/backup', adminPower('backup'), async (req, res) => {
  try {
    const safe = m => m ? m.findAll() : Promise.resolve([]);
    const [
      users, employees, categories, warehouses, items,
      customers, suppliers, financialYears, openingBalances, settings,
      salesOrders, salesOrderItems, deliveryNotes, deliveryNoteItems,
      salesInvoices, salesInvoiceItems, purchaseInvoices, purchaseInvoiceItems,
      salesReturns, salesReturnItems, purchaseReturns, purchaseReturnItems,
      cashReceipts, cashPayments, checks, expenses, otherIncome,
      stock, stockMovements, warehouseTransfers, warehouseTransferItems,
      itemAssemblies, itemAssemblyComponents,
    ] = await Promise.all([
      User.findAll(),
      safe(Employee), safe(Category), safe(Warehouse), safe(Item),
      safe(Customer), safe(Supplier), safe(FinancialYear), safe(OpeningBalance), Settings.findAll(),
      safe(SalesOrder), safe(SalesOrderItem), safe(DeliveryNote), safe(DeliveryNoteItem),
      safe(SalesInvoice), safe(SalesInvoiceItem), safe(PurchaseInvoice), safe(PurchaseInvoiceItem),
      safe(SalesReturn), safe(SalesReturnItem), safe(PurchaseReturn), safe(PurchaseReturnItem),
      safe(CashReceipt), safe(CashPayment), safe(Check), safe(Expense), safe(OtherIncome),
      safe(Stock), safe(StockMovement), safe(WarehouseTransfer), safe(WarehouseTransferItem),
      safe(ItemAssembly), safe(ItemAssemblyComponent),
    ]);

    const backup = {
      version: '1.0',
      createdAt: new Date().toISOString(),
      tables: {
        users, employees, categories, warehouses, items,
        customers, suppliers, financialYears, openingBalances, settings,
        salesOrders, salesOrderItems, deliveryNotes, deliveryNoteItems,
        salesInvoices, salesInvoiceItems, purchaseInvoices, purchaseInvoiceItems,
        salesReturns, salesReturnItems, purchaseReturns, purchaseReturnItems,
        cashReceipts, cashPayments, checks, expenses, otherIncome,
        stock, stockMovements, warehouseTransfers, warehouseTransferItems,
        itemAssemblies, itemAssemblyComponents,
      },
    };

    const date = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Disposition', `attachment; filename="plasticdb-backup-${date}.json"`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.json(backup);
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
});

module.exports = router;
