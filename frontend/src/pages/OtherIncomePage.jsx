import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import { MdAdd, MdDelete, MdSearch } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';

const incomeCategories = ['إيرادات متنوعة', 'بيع مخلفات', 'إيجار', 'أخرى'];
const emptyForm = { date: todayStr(), description: '', amount: '', category: 'أخرى' };

export default function OtherIncomePage() {
  const { can } = useAuth();
  const [income, setIncome] = useState([]);
  const [search, setSearch] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(emptyForm);

  const loadData = async (opts) => {
    try { setIncome((await api.get('/finance/other-income')).data); }
    catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const filtered = income.filter(i => !search || i.description.includes(search));
  const paged = usePaged(filtered, search);
  const totalIncome = filtered.reduce((s, i) => s + Number(i.amount), 0);

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm(emptyForm); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.description || !form.amount) return toast.error('أكمل البيانات');
    try {
      await api.post('/finance/other-income', { ...form, amount: Number(form.amount) });
      toast.success('تم تسجيل الإيراد');
      loadData(); saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذا الإيراد؟')) return;
    try { await api.delete(`/finance/other-income/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">إيرادات أخرى</h1>
        {can('other_income', 'create') && <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> إيراد جديد</button>}
      </div>

      <div className="stat-card max-w-xs">
        <p className="text-sm text-gray-500">إجمالي الإيرادات</p>
        <p className="text-xl font-bold text-success">{totalIncome.toLocaleString()} ج.م</p>
      </div>

      <div className="relative max-w-sm">
        <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
        <input className="erp-input pr-10" placeholder="بحث..." value={search} onChange={e => setSearch(e.target.value)} />
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>#</th><th>التاريخ</th><th>الوصف</th><th>التصنيف</th><th>المبلغ</th><th>إجراءات</th></tr></thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={6} className="text-center py-8 text-gray-400">لا توجد إيرادات</td></tr>}
            {paged.rows.map((inc, i) => (
              <tr key={inc.id}>
                <td className="text-gray-400">{paged.start + i + 1}</td>
                <td className="whitespace-nowrap">{fmtDate(inc.date)}</td>
                <td className="font-medium">{inc.description}</td>
                <td><span className="badge badge-green">{inc.category}</span></td>
                <td className="font-bold text-success whitespace-nowrap">{money(inc.amount)} ج.م</td>
                <td>{can('other_income', 'delete') && <button onClick={() => handleDelete(inc.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="إيراد" />
      </div>

      {showModal && (
        <Modal title="إيراد جديد" onClose={() => setShowModal(false)} width="max-w-md">
          <form onSubmit={handleSave} className="space-y-3">
            <div><label className="form-label">الوصف *</label><input className="erp-input" required value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">المبلغ *</label><input type="number" className="erp-input" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              <div><label className="form-label">التاريخ</label><DateInput className="erp-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            <div>
              <label className="form-label">التصنيف</label>
              <select className="erp-input" value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
                {incomeCategories.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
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
