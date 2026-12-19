const jwt = require('jsonwebtoken');
const { User } = require('../models');
const { runWithUser } = require('../utils/audit');
const { applyClosedView } = require('../utils/closedView');
const { DB_UNAVAILABLE } = require('../utils/errors');

// Sub-actions that mutate an existing record (as opposed to creating a new one)
const EDIT_ACTION_RE = /(?:^|\/)(post|approve|deliver|confirm|activate|close|restore|reopen)(?:\/|$)/;
const BULK_DELETE_RE = /bulk-delete/;
// correcting the date / prices of a posted invoice is its own permission, not part of "edit"
const CORRECT_RE = /(?:^|\/)correct(?:\/|$)/;

// A session that is being used does not run out under the person's hands: when less than half of the token's life is
// left, the response carries a fresh token (X-Refreshed-Token) that the screens keep. It stops at an absolute limit
// since the real sign-in (SESSION_MAX_HOURS, 168 = a week), after which a new sign-in is needed.
const SESSION_MAX_SECONDS = (Number(process.env.SESSION_MAX_HOURS) || 168) * 3600;
function refreshedToken(decoded, user, nowSec = Math.floor(Date.now() / 1000)) {
  if (!decoded.exp || !decoded.iat) return null;
  const life = decoded.exp - decoded.iat;
  if (life <= 0 || decoded.exp - nowSec > life / 2) return null;
  const signedInAt = decoded.auth_at || decoded.iat;
  if (nowSec - signedInAt > SESSION_MAX_SECONDS) return null;
  return jwt.sign({ id: user.id, username: user.username, role: user.role, auth_at: signedInAt }, process.env.JWT_SECRET, { expiresIn: life });
}

async function auth(req, res, next) {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'غير مصرح' });
  let decoded;
  try { decoded = jwt.verify(token, process.env.JWT_SECRET); }
  catch { return res.status(401).json({ error: 'توكن غير صالح' }); }
  // from here a failure is the database's, not the sign-in's: a 401 would sign everybody out
  try {
    const user = await User.findByPk(decoded.id);
    if (!user || !user.is_active) return res.status(401).json({ error: 'المستخدم غير نشط' });
    // a password change ends every session that was signed in before it
    if (user.password_changed_at && decoded.iat < Math.floor(new Date(user.password_changed_at).getTime() / 1000)) {
      return res.status(401).json({ error: 'انتهت الجلسة، سجّل الدخول من جديد' });
    }
    req.user = { id: user.id, username: user.username, role: user.role, permissions: user.permissions || {} };
    const fresh = refreshedToken(decoded, user);
    if (fresh) res.set('X-Refreshed-Token', fresh);
    // a user who may not see closed financial years never receives their rows (see utils/closedView.js)
    await applyClosedView(req, res);
  } catch (err) {
    console.error('Sign-in check failed:', err.message);
    return res.status(503).json({ error: DB_UNAVAILABLE });
  }
  // everything the request does from here on is attributed to this user in the audit log
  return runWithUser({ user: req.user, ip: req.ip, method: req.method, path: (req.originalUrl || '').split('?')[0] }, next);
}

function adminOnly(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'مسموح للمديرين فقط' });
  next();
}

// What only an admin account can do, one by one. A full admin has all of them; an admin account can be given
// fewer: its permissions then hold { admin_deny: [...] } with the powers taken away. (Everything else an admin
// does - all the screens, the audit log, the options... - is not in this list.)
const ADMIN_POWERS = ['users', 'wipe', 'backup', 'year_create', 'year_close', 'year_edit_closed', 'year_view_closed'];
function hasAdminPower(user, power) {
  if (user?.role !== 'admin') return false;
  const deny = user.permissions?.admin_deny;
  return !(Array.isArray(deny) && deny.includes(power));
}
function adminPower(power) {
  return (req, res, next) => {
    if (hasAdminPower(req.user, power)) return next();
    res.status(403).json({ error: 'مسموح للمديرين فقط' });
  };
}

function actionForRequest(req) {
  if (req.method === 'GET') return 'view';
  if (req.method === 'DELETE') return 'delete';
  if (req.method === 'PUT' || req.method === 'PATCH') return 'edit';
  if (req.method === 'POST') {
    if (BULK_DELETE_RE.test(req.path)) return 'delete';
    if (CORRECT_RE.test(req.path)) return 'correct';
    if (EDIT_ACTION_RE.test(req.path)) return 'edit';
    return 'create';
  }
  return 'view';
}

// Foundational reference data (used for dropdowns/lookups across almost every
// transactional page) stays viewable to any authenticated user regardless of
// their module permissions — otherwise a user with e.g. delivery_notes:view
// but no customers/items/warehouses permission can't even load that page,
// since it needs customer/item/warehouse names to render. Create/edit/delete
// on these modules still requires the explicit permission.
const ALWAYS_VIEWABLE_MODULES = new Set(['items', 'customers', 'suppliers', 'warehouses']);

function hasPermission(user, moduleName, action) {
  if (user?.role === 'admin') return true;
  if (action === 'view' && ALWAYS_VIEWABLE_MODULES.has(moduleName)) return true;
  const perms = user?.permissions?.[moduleName];
  return Array.isArray(perms) && perms.includes(action);
}

// Applies a single fixed permission module to every route in the mounted router.
function requireModule(moduleName) {
  return (req, res, next) => {
    if (hasPermission(req.user, moduleName, actionForRequest(req))) return next();
    res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
  };
}

// Read-only tools (the audit log, the integrity check): the whole router needs the module's "view" permission,
// whatever the method (the integrity check is a POST-free GET, but nothing here may ever write).
function requireView(moduleName) {
  return (req, res, next) => {
    if (hasPermission(req.user, moduleName, 'view')) return next();
    res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
  };
}

// For routers that mix multiple resources (e.g. finance.js, settings.js):
// pathModuleMap is an array of [RegExp, moduleName] tested against req.path.
// Unmatched paths pass through (e.g. admin-only routes that check permissions themselves).
function requireModuleByPath(pathModuleMap) {
  return (req, res, next) => {
    const entry = pathModuleMap.find(([re]) => re.test(req.path));
    if (!entry) return next();
    if (hasPermission(req.user, entry[1], actionForRequest(req))) return next();
    res.status(403).json({ error: 'ليس لديك صلاحية لتنفيذ هذا الإجراء' });
  };
}

module.exports = { refreshedToken, auth, adminOnly, adminPower, hasAdminPower, ADMIN_POWERS, requireModule, requireView, requireModuleByPath, hasPermission };
