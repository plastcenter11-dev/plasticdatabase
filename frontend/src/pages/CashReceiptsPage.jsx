import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { MdAdd, MdDelete, MdSearch, MdEdit, MdPrint } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import useServerList from '../hooks/useServerList';
import Pager from '../components/Pager';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';
import useCompanyInfo from '../hooks/useCompanyInfo';
import { printVoucher } from '../utils/voucher';
import QuickAddParty from '../components/QuickAddParty';

const emptyForm = { customer_id: '', amount: '', payment_method: 'نقدي', date: todayStr(), notes: '' };

export default function CashReceiptsPage() {
  const { can } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState(null);
  const company = useCompanyInfo();

  const loadLookups = async (opts) => {
    try { setCustomers((await api.get('/customers')).data); }
    catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadLookups(); }, []);
  const list = useServerList('/finance/cash-receipts', { search });
  const loadData = (opts) => Promise.all([loadLookups(opts), list.reload(opts)]);
  useAutoRefresh(loadData);




  const totalAmount = list.summary?.total ?? 0;
  const selectedCustomer = customers.find(c => c.id === Number(form.customer_id));
  // while editing, the old receipt is already in the balance: the preview takes it back out first
  const editingOld = editingId ? list.rows.find(r => r.id === editingId) : null;

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setEditingId(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (r) => {
    setEditingId(r.id);
    setForm({ customer_id: String(r.customer_id || ''), amount: String(r.amount), payment_method: r.payment_method || 'نقدي', date: String(r.date).slice(0, 10), notes: r.notes || '' });
    setShowModal(true);
  };
  const handlePrint = (r) => printVoucher({
    company, title: 'إيصال استلام نقدية', number: r.receipt_no, date: r.date,
    partyLabel: 'استلمنا من السيد / السادة', partyName: r.Customer?.name, amount: r.amount,
    rows: [['طريقة الدفع', r.payment_method]], notes: r.notes,
  });

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.customer_id || !form.amount) return toast.error('أكمل البيانات');
    try {
      const body = { ...form, customer_id: Number(form.customer_id), amount: Number(form.amount) };
      if (editingId) {
        await api.put(`/finance/cash-receipts/${editingId}`, body);
        toast.success('تم تعديل التحصيل'); loadData(); setShowModal(false); return;
      }
      await api.post('/finance/cash-receipts', body);
      toast.success('تم تسجيل التحصيل');
      loadData(); saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذا التحصيل؟')) return;
    try { await api.delete(`/finance/cash-receipts/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">حركات تحصيل نقدية</h1>
        <div className="flex gap-2">
          {can('cash_receipts', 'create') && <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> تحصيل جديد</button>}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 max-w-md">
        <div className="stat-card"><p className="text-sm text-gray-500">عدد التحصيلات</p><p className="text-lg font-bold">{(list.summary?.count ?? 0).toLocaleString()}</p></div>
        <div className="stat-card"><p className="text-sm text-gray-500">إجمالي التحصيلات</p><p className="text-lg font-bold text-success">{totalAmount.toLocaleString()} ج.م</p></div>
      </div>

      <div className="relative max-w-sm">
        <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
        <input className="erp-input pr-10" placeholder="بحث..." value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>رقم الإيصال</th><th>التاريخ</th><th>العميل</th><th>المبلغ</th><th>طريقة الدفع</th><th>ملاحظات</th><th>إجراءات</th></tr></thead>
          <tbody>
            {list.loaded && list.total === 0 && <tr><td colSpan={7} className="text-center py-8 text-gray-400">لا توجد تحصيلات</td></tr>}
            {list.rows.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-sm">{r.receipt_no}</td>
                <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                <td className="font-medium">{r.Customer?.name || '-'}</td>
                <td className="font-bold text-success whitespace-nowrap">{money(r.amount)} ج.م</td>
                <td><span className="badge badge-blue">{r.payment_method}</span></td>
                <td className="text-sm text-gray-500">{r.notes}</td>
                <td><div className="flex gap-1">
                  <button onClick={() => handlePrint(r)} title="طباعة الإيصال" className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdPrint size={14} /></button>
                  {can('cash_receipts', 'edit') && <button onClick={() => openEdit(r)} title="تعديل" className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>}
                  {can('cash_receipts', 'delete') && <button onClick={() => handleDelete(r.id)} title="حذف" className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={list} noun="تحصيل" />
      </div>

      {showModal && (
        <Modal title={editingId ? `تعديل تحصيل ${list.rows.find(r => r.id === editingId)?.receipt_no || ''}` : 'تحصيل نقدي جديد'} onClose={() => setShowModal(false)} width="max-w-md">
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label className="form-label flex items-center justify-between gap-2">العميل * <QuickAddParty kind="customer" onCreated={p => { setCustomers(prev => [p, ...prev]); setForm(f => ({ ...f, customer_id: String(p.id) })); }} /></label>
              <SearchableSelect className="erp-input" required value={form.customer_id} onChange={e => setForm({ ...form, customer_id: e.target.value })}>
                <option value="">— اختر —</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SearchableSelect>
              {selectedCustomer && (
                <div className={`mt-1.5 text-sm rounded-lg px-3 py-1.5 space-y-0.5 ${Number(selectedCustomer.balance) > 0 ? 'bg-red-50 text-red-700' : Number(selectedCustomer.balance) < 0 ? 'bg-green-50 text-green-700' : 'bg-gray-50 text-gray-600'}`}>
                  <div>رصيد العميل الحالي: <strong>{money(selectedCustomer.balance)} ج.م</strong></div>
                  {Number(form.amount) > 0 && (
                    <div>الرصيد المتوقع بعد الدفعة: <strong>{money(Number(selectedCustomer.balance) - Number(form.amount) + (editingOld && Number(editingOld.customer_id) === Number(form.customer_id) ? Number(editingOld.amount) : 0))} ج.م</strong></div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">المبلغ *</label><input type="number" className="erp-input" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              <div><label className="form-label">التاريخ</label><DateInput className="erp-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            <div>
              <label className="form-label">طريقة الدفع</label>
              <select className="erp-input" value={form.payment_method} onChange={e => setForm({ ...form, payment_method: e.target.value })}>
                <option value="نقدي">نقدي</option>
                <option value="تحويل بنكي">تحويل بنكي</option>
              </select>
            </div>
            <div><label className="form-label">ملاحظات</label><input className="erp-input" value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></div>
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
