'use strict';

// Clear all business data (admin only, see app.js): customers, suppliers, items, warehouses, invoices, receipts,
// checks, stock, financial years, the audit log ... The user accounts and the Settings table stay.
//
// The signed-in admin must type their own password again, a complete backup is taken first (nothing is deleted if
// it fails), and the clearing is written to the audit log afterwards. The only way back is that backup
// (Settings > Backup > restore).

const router = require('express').Router();
const path = require('path');
const bcrypt = require('bcryptjs');
const { User } = require('../models');
const { record } = require('../utils/audit');
const loginGuard = require('../utils/loginGuard');
const { copyBeforeWipe } = require('../utils/dbDump');
const { connect, plan, wipe } = require('../utils/wipeData');
const { describeError, errorStatus } = require('../utils/errors');

let running = false;

// what a clearing would delete (read only)
router.get('/', async (req, res) => {
  let db;
  try {
    db = await connect();
    const p = await plan(db);
    res.json({ database: process.env.DB_NAME, tables: p.tables, users: p.users, total_rows: p.tables.reduce((s, t) => s + t.rows, 0) });
  } catch (err) { res.status(errorStatus(err)).json({ error: describeError(err) }); }
  finally { if (db) await db.end().catch(() => {}); }
});

router.post('/', async (req, res) => {
  if (running) return res.status(409).json({ error: 'عملية مسح شغالة بالفعل' });
  running = true;
  let db;
  try {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) return res.status(400).json({ error: 'اكتب كلمة المرور' });

    // a wrong password counts like a wrong sign-in: the same lock after a few failures
    const guardName = `wipe:${req.user.username}`;
    const blocked = loginGuard.check(req.ip, guardName);
    if (blocked) return res.status(429).json({ error: `محاولات كتيرة. حاول بعد ${Math.max(1, Math.ceil(blocked.retryAfterSec / 60))} دقيقة` });
    const me = await User.findByPk(req.user.id);
    if (!me || !(await bcrypt.compare(password, me.password))) {
      loginGuard.recordFailure(req.ip, guardName);
      return res.status(400).json({ error: 'كلمة المرور غير صحيحة — لم يتم مسح شيء' }); // not 401: the screens sign out on 401
    }
    loginGuard.recordSuccess(req.ip, guardName);

    let backup;
    try { backup = await copyBeforeWipe(); }
    catch (err) {
      console.error('Wipe: backup failed:', err.message);
      return res.status(500).json({ error: 'تعذّر أخذ نسخة احتياطية قبل المسح — لم يتم مسح شيء' });
    }

    db = await connect();
    const before = await plan(db);
    const keepOthers = req.body?.delete_other_users === true;
    const left = await wipe(db, { keepUsers: keepOthers ? { id: me.id } : null });
    if (left.length) throw new Error(`لم يتم تفريغ: ${left.join('، ')}`);

    // the audit log was emptied too: leave one line saying who did it
    await record({ action: 'wipe_data', entity: 'System', label: `مسح كل البيانات (${before.tables.reduce((s, t) => s + t.rows, 0)} سجل)`, username: me.username, user_id: me.id, ip: req.ip })
      .catch((err) => console.error('audit log failed:', err.message));

    res.json({ ok: true, backup: path.basename(backup), deleted_rows: before.tables.reduce((s, t) => s + t.rows, 0) });
  } catch (err) {
    console.error('Wipe failed:', err.message);
    res.status(errorStatus(err)).json({ error: describeError(err) });
  } finally {
    running = false;
    if (db) await db.end().catch(() => {});
  }
});

module.exports = router;
