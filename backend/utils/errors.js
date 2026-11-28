'use strict';

// Turns the errors Sequelize throws into something a person can act on.
// A duplicate document number used to come back as the bare text "Validation
// error", a missing required field as "Invoice.date cannot be null", and so on.

const FIELD_LABELS = {
  invoice_no: 'رقم الفاتورة', receipt_no: 'رقم السند', payment_no: 'رقم السند', return_no: 'رقم المرتجع',
  note_no: 'رقم الإذن', check_no: 'رقم الشيك', code: 'الكود', username: 'اسم المستخدم', name: 'الاسم',
  date: 'التاريخ', amount: 'المبلغ', quantity: 'العدد', weight: 'الوزن', price: 'السعر', total: 'الإجمالي',
  description: 'الوصف', customer_id: 'العميل', supplier_id: 'المورد', item_id: 'الصنف', warehouse_id: 'المخزن',
  party_id: 'الطرف', party_type: 'نوع الطرف', due_date: 'تاريخ الاستحقاق', movement_type: 'نوع الحركة',
  start_date: 'تاريخ البداية', end_date: 'تاريخ النهاية',
};

const label = (path) => {
  const key = String(path || '').split('.').pop();
  return FIELD_LABELS[key] || key;
};

const DB_UNAVAILABLE = 'قاعدة البيانات غير متاحة حالياً، حاول تاني بعد لحظات';
const LOST_CODES = new Set(['PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'ER_SERVER_SHUTDOWN', 'ER_QUERY_INTERRUPTED']);

// the database could not be reached, or the connection broke: nothing is wrong with the request itself
function isConnectionError(err) {
  if (!err) return false;
  if (/^Sequelize(Connection|HostNot|AccessDenied|InvalidConnection)\w*Error$/.test(err.name || '')) return true;
  const code = err.parent?.code || err.original?.code || err.code;
  return LOST_CODES.has(code) || /closed state|Connection lost|server has gone away/i.test(err.message || '');
}

// two saves got in each other's way in the database: nothing was saved, and trying again works
const CONFLICT = 'حصل تعارض مع حفظ آخر في نفس اللحظة، حاول مرة أخرى';
const isLockConflict = (err) => ['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(err?.parent?.code || err?.original?.code || err?.code);

function describeError(err) {
  if (!err) return 'خطأ';
  if (isConnectionError(err)) { console.error('Database unavailable:', err.message); return DB_UNAVAILABLE; }
  if (isLockConflict(err)) { console.error('Lock conflict:', err.message); return CONFLICT; }
  const first = err.errors && err.errors[0];
  switch (err.name) {
    case 'SequelizeUniqueConstraintError': {
      const fields = err.fields || {};
      const path = (first && first.path) || Object.keys(fields)[0] || '';
      const value = first && first.value != null ? first.value : Object.values(fields)[0];
      return value != null && value !== '' ? `${label(path)} «${value}» مستخدم من قبل` : `${label(path)} مستخدم من قبل`;
    }
    case 'SequelizeValidationError': {
      const parts = (err.errors || []).map(e => (e.type === 'notNull Violation' ? `الحقل «${label(e.path)}» مطلوب` : e.message));
      return parts.length ? parts.join('، ') : err.message;
    }
    case 'SequelizeForeignKeyConstraintError':
      return 'السجل مرتبط ببيانات أخرى، أو يشير إلى سجل غير موجود';
    default:
      // a database or driver error names tables and columns: that belongs in the server log, not on the
      // screen of whoever is connected (the server is reachable from the internet)
      if ((err.name && err.name.startsWith('Sequelize')) || err.sql || err.code) {
        console.error('Database error:', err.name, err.message);
        return 'حدث خطأ في قاعدة البيانات';
      }
      return err.message;
  }
}

// bad input is the caller's to fix (400); anything else is a real server error
function errorStatus(err) {
  if (err && Number.isInteger(err.status)) return err.status;
  if (isConnectionError(err)) return 503;
  if (isLockConflict(err)) return 409;
  return err && (err.name === 'SequelizeUniqueConstraintError' || err.name === 'SequelizeValidationError') ? 400 : 500;
}

module.exports = { describeError, errorStatus, isConnectionError, DB_UNAVAILABLE, CONFLICT };
