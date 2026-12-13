import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import { MdAdd, MdEdit, MdDelete } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';

const allPermissions = [
  { key: 'items', label: 'الأصناف' },
  { key: 'warehouses', label: 'المخازن' },
  { key: 'stock', label: 'حركة المخزون (صرف/إضافة/تحويل)' },
  { key: 'customers', label: 'العملاء' },
  { key: 'suppliers', label: 'الموردين' },
  { key: 'delivery_notes', label: 'إذون التسليم' },
  { key: 'sales_invoices', label: 'فواتير البيع (والمرتجعات)' },
  { key: 'purchase_invoices', label: 'فواتير الشراء (والمرتجعات)' },
  { key: 'cash_receipts', label: 'تحصيلات نقدية' },
  { key: 'cash_payments', label: 'مدفوعات نقدية' },
  { key: 'checks', label: 'الشيكات' },
  { key: 'expenses', label: 'المصروفات' },
  { key: 'other_income', label: 'إيرادات أخرى' },
  { key: 'employees', label: 'الموظفين' },
  { key: 'financial_years', label: 'السنوات المالية والأرصدة الافتتاحية' },
  { key: 'reports', label: 'التقارير' },
  // management tools that used to be the admin's alone. Users, wipe-all-data, backup/restore and closing a financial
  // year stay admin-only: restoring or reading a backup is a way to become admin.
  { key: 'options', label: 'الخيارات وبيانات المنشأة (إعدادات)' },
  { key: 'record_protection', label: 'حماية السجلات وإلغاء الحماية' },
  { key: 'audit_log', label: 'سجل العمليات (عرض فقط)' },
  { key: 'integrity', label: 'فحص سلامة الحسابات (عرض فقط)' },
];

// what an admin account has beyond the screens' permissions. All on by default; each can be taken away from one
// admin account (kept in its permissions as admin_deny). A restricted admin cannot give an account more than they have.
const ADMIN_POWERS = [
  { key: 'users', label: 'حقوق المستخدمين (إضافة وتعديل وحذف الحسابات وتحديد صلاحياتهم)' },
  { key: 'wipe', label: 'مسح كل البيانات' },
  { key: 'backup', label: 'النسخة الاحتياطية (تشغيل وتنزيل واستعادة وتغيير مجلد النسخة الإضافية)' },
  { key: 'year_create', label: 'إضافة سنة مالية جديدة' },
  { key: 'year_close', label: 'إقفال السنة المالية وإعادة فتحها' },
  { key: 'year_edit_closed', label: 'تعديل سنة مالية مقفولة' },
  { key: 'year_view_closed', label: 'رؤية حركات السنوات المقفولة' },
];

// the columns that mean something for a section (the others are not shown); a section not listed has all four
const ONLY = { options: ['view', 'edit'], record_protection: ['view', 'edit'], audit_log: ['view'], integrity: ['view'] };

// the sections that have the extra "correct a posted document" permission (its date and prices)
// (the extra column of the table) the invoices can have a posted document corrected; the financial years can be
// looked at when closed - nobody but the admin sees a closed year without it
const SPECIAL = {
  sales_invoices: { action: 'correct', label: 'تصحيح مرحّل', title: 'تعديل تاريخ وأسعار الفواتير المرحّلة' },
  purchase_invoices: { action: 'correct', label: 'تصحيح مرحّل', title: 'تعديل تاريخ وأسعار الفواتير المرحّلة' },
  financial_years: { action: 'view_closed', label: 'عرض المقفول', title: 'عرض حركات السنوات المالية المقفولة (بدونها لا يرى المستخدم أي شيء من سنة مقفولة)' },
};

const emptyForm ={ username: '', password: '', role: 'user', is_active: true, permissions: {} };

export default function UsersPage() {
  const { user: me, hasPower } = useAuth();
  const [users, setUsers] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadData = async () => {
    try { setUsers((await api.get('/users')).data); }
    catch { toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);

  const togglePerm = (key, action) => {
    const perms = { ...form.permissions };
    if (!perms[key]) perms[key] = [];
    if (perms[key].includes(action)) perms[key] = perms[key].filter(a => a !== action);
    else perms[key] = [...perms[key], action];
    if (perms[key].length === 0) delete perms[key];
    setForm({ ...form, permissions: perms });
  };

  const denied = form.permissions?.admin_deny || [];
  const togglePower = (key) => {
    const next = denied.includes(key) ? denied.filter(k => k !== key) : [...denied, key];
    setForm({ ...form, permissions: next.length ? { admin_deny: next } : {} });
  };
  const editingSelf = !!editing && editing.id === me?.id;
  // a restricted admin cannot give a power they do not have
  const lackedByMe = (key) => !hasPower(key);

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.username) return toast.error('أدخل اسم المستخدم');
    if (!editing && !form.password) return toast.error('أدخل كلمة المرور');
    try {
      const payload = { ...form };
      if (editing && !payload.password) delete payload.password;
      if (editing) { await api.put(`/users/${editing.id}`, payload); toast.success('تم التحديث'); }
      else { await api.post('/users', payload); toast.success('تمت الإضافة'); }
      loadData(); if (editing) setShowModal(false); else saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذا المستخدم؟')) return;
    try { await api.delete(`/users/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-gray-800">حقوق المستخدمين</h1>
        <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> إضافة مستخدم</button>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>#</th><th>اسم المستخدم</th><th>الدور</th><th>الصلاحيات</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>
            {users.length === 0 && <tr><td colSpan={6} className="text-center py-8 text-gray-400">لا يوجد مستخدمين</td></tr>}
            {users.map((u, i) => (
              <tr key={u.id}>
                <td className="text-gray-400">{i + 1}</td>
                <td className="font-medium">{u.username}</td>
                <td>{u.role === 'admin' ? <span className="badge badge-red">مسؤول</span> : <span className="badge badge-blue">مستخدم</span>}</td>
                <td className="text-sm text-gray-500">
                  {u.role === 'admin' ? ((u.permissions?.admin_deny || []).length ? 'كل الصلاحيات ما عدا: ' + u.permissions.admin_deny.map(k => ADMIN_POWERS.find(p => p.key === k)?.label.split(' (')[0] || k).join('، ') : 'كل الصلاحيات') : !u.permissions || Object.keys(u.permissions).length === 0 ? 'بدون صلاحيات' :
                    Object.entries(u.permissions).map(([k, v]) => {
                      const perm = allPermissions.find(p => p.key === k);
                      return <span key={k} className="badge badge-gray ml-1 mb-1">{perm?.label}: {Array.isArray(v) ? v.join('/') : v}</span>;
                    })
                  }
                </td>
                <td>{u.is_active ? <span className="badge badge-green">نشط</span> : <span className="badge badge-gray">غير نشط</span>}</td>
                <td>
                  <div className="flex gap-1">
                    <button onClick={() => { setEditing(u); setForm({ username: u.username, password: '', role: u.role, is_active: u.is_active, permissions: u.permissions || {} }); setShowModal(true); }} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>
                    {u.id !== me?.id && <button onClick={() => handleDelete(u.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && (
        <Modal title={editing ? 'تعديل مستخدم' : 'إضافة مستخدم'} onClose={() => setShowModal(false)} width="max-w-2xl">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div><label className="form-label">اسم المستخدم *</label><input className="erp-input" required value={form.username} onChange={e => setForm({ ...form, username: e.target.value })} /></div>
              <div><label className="form-label">{editing ? 'كلمة مرور جديدة' : 'كلمة المرور *'}</label><input type="password" className="erp-input" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /></div>
              <div><label className="form-label">الدور</label><select className="erp-input" value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}><option value="admin">مسؤول</option><option value="user">مستخدم</option></select></div>
            </div>

            {form.role === 'admin' && (
              <div>
                <label className="form-label">صلاحيات المسؤول الإضافية <span className="text-xs text-gray-500 font-normal">(شيل العلامة من اللي عايز تمنعه عن هذا المسؤول)</span></label>
                <div className="border rounded-lg p-3 space-y-1.5">
                  {ADMIN_POWERS.map(p => (
                    <label key={p.key} className={`flex items-center gap-2 text-sm ${editingSelf || lackedByMe(p.key) ? 'opacity-60' : ''}`}>
                      <input type="checkbox" checked={!denied.includes(p.key)} disabled={editingSelf || lackedByMe(p.key)} onChange={() => togglePower(p.key)} />
                      {p.label}
                    </label>
                  ))}
                  <p className="text-xs text-gray-500 pt-1">باقي صلاحيات المسؤول (كل الشاشات، سجل العمليات، الخيارات، حماية السجلات، فحص السلامة، اعتماد الفواتير) بتفضل له كلها.{editingSelf ? ' مش ممكن تغيّر صلاحياتك الإدارية من حسابك.' : ''}</p>
                </div>
              </div>
            )}

            {form.role === 'user' && (
              <div>
                <label className="form-label">الصلاحيات</label>
                <div className="border rounded-lg p-3 max-h-64 overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead><tr><th className="text-right pb-2">القسم</th><th className="text-center pb-2">عرض</th><th className="text-center pb-2">إضافة</th><th className="text-center pb-2">تعديل</th><th className="text-center pb-2">حذف</th><th className="text-center pb-2" title="تعديل تاريخ وأسعار الفواتير المرحّلة">صلاحية خاصة</th></tr></thead>
                    <tbody>
                      {allPermissions.map(p => (
                        <tr key={p.key} className="border-t">
                          <td className="py-2 font-medium">{p.label}</td>
                          {['view', 'create', 'edit', 'delete'].map(action => (
                            <td key={action} className="text-center py-2">
                              {(ONLY[p.key] || ['view', 'create', 'edit', 'delete']).includes(action)
                                ? <input type="checkbox" checked={form.permissions[p.key]?.includes(action) || false} onChange={() => togglePerm(p.key, action)} />
                                : <span className="text-gray-300">—</span>}
                            </td>
                          ))}
                          <td className="text-center py-2">
                            {SPECIAL[p.key]
                              ? (<label className="inline-flex items-center gap-1 text-xs text-gray-600" title={SPECIAL[p.key].title}>
                                  <input type="checkbox" checked={form.permissions[p.key]?.includes(SPECIAL[p.key].action) || false} onChange={() => togglePerm(p.key, SPECIAL[p.key].action)} />
                                  {SPECIAL[p.key].label}
                                </label>)
                              : <span className="text-gray-300">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              <input type="checkbox" id="user_active" checked={form.is_active} onChange={e => setForm({ ...form, is_active: e.target.checked })} />
              <label htmlFor="user_active" className="text-sm text-gray-700">مستخدم نشط</label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
