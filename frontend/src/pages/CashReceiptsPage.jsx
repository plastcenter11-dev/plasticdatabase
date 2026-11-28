import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { MdAdd, MdDelete, MdSearch } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';

const emptyForm = { customer_id: '', amount: '', payment_method: 'نقدي', date: todayStr(), notes: '' };

export default function CashReceiptsPage() {
  const { can } = useAuth();
  const [receipts, setReceipts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const loadData = async (opts) => {
    try {
      const [r, c] = await Promise.all([api.get('/finance/cash-receipts'), api.get('/customers')]);
      setReceipts(r.data); setCustomers(c.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const filtered = receipts.filter(r => {
    if (!search) return true;
    return r.receipt_no?.includes(search) || r.Customer?.name?.includes(search);
  });
  const paged = usePaged(filtered, search);

  const totalAmount = receipts.reduce((s, r) => s + Number(r.amount), 0);
  const selectedCustomer = customers.find(c => c.id === Number(form.customer_id));

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm(emptyForm); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.customer_id || !form.amount) return toast.error('أكمل البيانات');
    try {
      await api.post('/finance/cash-receipts', { ...form, customer_id: Number(form.customer_id), amount: Number(form.amount) });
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
        <div className="stat-card"><p className="text-sm text-gray-500">عدد التحصيلات</p><p className="text-lg font-bold">{receipts.length}</p></div>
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
            {filtered.length === 0 && <tr><td colSpan={7} className="text-center py-8 text-gray-400">لا توجد تحصيلات</td></tr>}
            {paged.rows.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-sm">{r.receipt_no}</td>
                <td>{r.date}</td>
                <td className="font-medium">{r.Customer?.name || '-'}</td>
                <td className="font-bold text-success">{Number(r.amount).toLocaleString()} ج.م</td>
                <td><span className="badge badge-blue">{r.payment_method}</span></td>
                <td className="text-sm text-gray-500">{r.notes}</td>
                <td>{can('cash_receipts', 'delete') && <button onClick={() => handleDelete(r.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="تحصيل" />
      </div>

      {showModal && (
        <Modal title="تحصيل نقدي جديد" onClose={() => setShowModal(false)} width="max-w-md">
          <form onSubmit={handleSave} className="space-y-3">
            <div>
              <label className="form-label">العميل *</label>
              <SearchableSelect className="erp-input" required value={form.customer_id} onChange={e => setForm({ ...form, customer_id: e.target.value })}>
                <option value="">— اختر —</option>
                {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SearchableSelect>
              {selectedCustomer && (
                <div className={`mt-1.5 text-sm rounded-lg px-3 py-1.5 space-y-0.5 ${Number(selectedCustomer.balance) > 0 ? 'bg-red-50 text-red-700' : Number(selectedCustomer.balance) < 0 ? 'bg-green-50 text-green-700' : 'bg-gray-50 text-gray-600'}`}>
                  <div>رصيد العميل الحالي: <strong>{Number(selectedCustomer.balance).toLocaleString()} ج.م</strong></div>
                  {Number(form.amount) > 0 && (
                    <div>الرصيد المتوقع بعد الدفعة: <strong>{(Number(selectedCustomer.balance) - Number(form.amount)).toLocaleString()} ج.م</strong></div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">المبلغ *</label><input type="number" className="erp-input" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              <div><label className="form-label">التاريخ</label><input type="date" className="erp-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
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
