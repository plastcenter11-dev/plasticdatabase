import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { MdAdd, MdDelete, MdSearch, MdCheckCircle, MdCancel, MdShoppingCart, MdPrint } from 'react-icons/md';
import useCompanyInfo from '../hooks/useCompanyInfo';
import { printVoucher } from '../utils/voucher';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';
import QuickAddParty from '../components/QuickAddParty';

const makeEmptyForm = (partyType) => ({ check_no: '', party_type: partyType, party_id: '', amount: '', due_date: '', bank_name: '', date: todayStr() });

// One page for both directions of checks: 'customer' = checks we receive
// (حركات تحصيل شيكات), 'supplier' = checks we issue (حركات دفع شيكات).
export default function ChecksPage({ partyType = 'customer' }) {
  const isSupplier = partyType === 'supplier';
  const navigate = useNavigate();
  const { can } = useAuth();
  const [checks, setChecks] = useState([]);
  const [parties, setParties] = useState([]);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState(() => makeEmptyForm(partyType));
  const [bouncing, setBouncing] = useState(null);
  const [bounceDate, setBounceDate] = useState('');

  const loadData = async (opts) => {
    try {
      const [ch, pa] = await Promise.all([api.get('/finance/checks'), api.get(isSupplier ? '/suppliers' : '/customers')]);
      setChecks(ch.data.filter(c => c.party_type === partyType)); setParties(pa.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const today = todayStr();
  const filtered = checks.filter(ch => {
    const matchSearch = !search || ch.check_no?.includes(search);
    const matchStatus = !filterStatus || ch.status === filterStatus;
    return matchSearch && matchStatus;
  });
  const paged = usePaged(filtered, [search, filterStatus, partyType]);

  const getPartyName = (ch) => parties.find(c => c.id === ch.party_id)?.name || '-';
  const selectedParty = parties.find(p => p.id === Number(form.party_id));
  const isOverdue = (ch) => ch.status === 'pending' && ch.due_date < today;
  const pendingTotal = checks.filter(c => c.status === 'pending').reduce((s, c) => s + Number(c.amount), 0);
  const overdueCount = checks.filter(c => isOverdue(c)).length;

  const statusBadge = (ch) => {
    if (ch.status === 'collected') return <span className="badge badge-green">{isSupplier ? 'تم الصرف' : 'تم التحصيل'}</span>;
    if (ch.status === 'bounced') return <span className="badge badge-red">مرتجع</span>;
    if (isOverdue(ch)) return <span className="badge badge-red">متأخر</span>;
    return <span className="badge badge-yellow">قيد الانتظار</span>;
  };

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm(makeEmptyForm(partyType)); setShowModal(true); };
  const company = useCompanyInfo();
  const handlePrint = (ch) => printVoucher({
    company, title: isSupplier ? 'إذن تسليم شيك' : 'إيصال استلام شيك', number: ch.check_no, date: ch.date,
    partyLabel: isSupplier ? 'سلّمنا إلى السيد / السادة' : 'استلمنا من السيد / السادة', partyName: getPartyName(ch), amount: ch.amount,
    rows: [['رقم الشيك', ch.check_no], ['البنك', ch.bank_name], ['تاريخ الاستحقاق', fmtDate(ch.due_date)]], notes: ch.notes,
  });

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.party_id || !form.amount || !form.check_no) return toast.error('أكمل البيانات');
    try {
      await api.post('/finance/checks', { ...form, party_id: Number(form.party_id), amount: Number(form.amount) });
      toast.success('تم تسجيل الشيك');
      loadData(); saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleCollect = async (id) => {
    try { await api.put(`/finance/checks/${id}`, { status: 'collected' }); toast.success(isSupplier ? 'تم صرف الشيك' : 'تم تحصيل الشيك'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const openBounce = (ch) => { setBouncing(ch); setBounceDate(today); };

  const confirmBounce = async () => {
    if (!bounceDate) return toast.error('أدخل تاريخ الارتداد');
    try {
      await api.put(`/finance/checks/${bouncing.id}`, { status: 'bounced', bounced_date: bounceDate });
      toast.error('تم تسجيل الشيك كمرتجع');
      setBouncing(null); loadData();
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذا الشيك؟')) return;
    try { await api.delete(`/finance/checks/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">{isSupplier ? 'حركات دفع شيكات' : 'حركات تحصيل شيكات'}</h1>
        <div className="flex gap-2">
          {!isSupplier && <button onClick={() => navigate('/delivery-notes', { state: { openNew: true } })} className="erp-btn erp-btn-outline flex items-center gap-1"><MdShoppingCart size={18} /> إذن تسليم جديد</button>}
          {can('checks', 'create') && <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> شيك جديد</button>}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 max-w-xl">
        <div className="stat-card"><p className="text-sm text-gray-500">قيد الانتظار</p><p className="text-lg font-bold text-warning">{pendingTotal.toLocaleString()} ج.م</p></div>
        <div className="stat-card"><p className="text-sm text-gray-500">شيكات متأخرة</p><p className="text-lg font-bold text-danger">{overdueCount}</p></div>
        <div className="stat-card"><p className="text-sm text-gray-500">إجمالي الشيكات</p><p className="text-lg font-bold">{checks.length}</p></div>
      </div>

      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
          <input className="erp-input pr-10" placeholder="بحث..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="erp-input w-auto min-w-[130px]" value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
          <option value="">كل الحالات</option>
          <option value="pending">قيد الانتظار</option>
          <option value="collected">{isSupplier ? 'تم الصرف' : 'تم التحصيل'}</option>
          <option value="bounced">مرتجع</option>
        </select>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>رقم الشيك</th><th>التاريخ</th><th>{isSupplier ? 'المورد' : 'العميل'}</th><th>المبلغ</th><th>تاريخ الاستحقاق</th><th>البنك</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={8} className="text-center py-8 text-gray-400">لا توجد شيكات</td></tr>}
            {paged.rows.map(ch => (
              <tr key={ch.id} className={isOverdue(ch) ? 'bg-red-50' : ''}>
                <td className="font-mono text-sm">{ch.check_no}</td>
                <td className="whitespace-nowrap">{fmtDate(ch.date)}</td>
                <td className="font-medium">{getPartyName(ch)}</td>
                <td className="font-bold whitespace-nowrap">{money(ch.amount)} ج.م</td>
                <td className={`whitespace-nowrap ${isOverdue(ch) ? 'text-red-600 font-bold' : ''}`}>{fmtDate(ch.due_date)}</td>
                <td className="text-sm text-gray-600">{ch.bank_name}</td>
                <td>{statusBadge(ch)}</td>
                <td>
                  <div className="flex gap-1">
                    <button onClick={() => handlePrint(ch)} title={isSupplier ? 'طباعة إذن تسليم الشيك' : 'طباعة إيصال استلام الشيك'} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdPrint size={14} /></button>
                    {ch.status === 'pending' && can('checks', 'edit') && (
                      <>
                        <button onClick={() => handleCollect(ch.id)} className="erp-btn erp-btn-success py-1 px-2 text-xs" title={isSupplier ? 'تم الصرف' : 'تحصيل'}><MdCheckCircle size={14} /></button>
                        <button onClick={() => openBounce(ch)} className="erp-btn erp-btn-warning py-1 px-2 text-xs" title="مرتجع"><MdCancel size={14} /></button>
                      </>
                    )}
                    {can('checks', 'delete') && <button onClick={() => handleDelete(ch.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="شيك" />
      </div>

      {showModal && (
        <Modal title={isSupplier ? 'شيك دفع جديد' : 'شيك قبض جديد'} onClose={() => setShowModal(false)} width="max-w-md">
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">رقم الشيك *</label><input className="erp-input" required value={form.check_no} onChange={e => setForm({ ...form, check_no: e.target.value })} /></div>
              <div><label className="form-label">التاريخ</label><DateInput className="erp-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            <div>
              <label className="form-label flex items-center justify-between gap-2">{isSupplier ? 'المورد *' : 'العميل *'} <QuickAddParty kind={isSupplier ? 'supplier' : 'customer'} onCreated={p => { setParties(prev => [p, ...prev]); setForm(f => ({ ...f, party_id: String(p.id) })); }} /></label>
              <SearchableSelect className="erp-input" required value={form.party_id} onChange={e => setForm({ ...form, party_id: e.target.value })}>
                <option value="">— اختر —</option>
                {parties.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </SearchableSelect>
              {selectedParty && (
                <div className={`mt-1.5 text-sm rounded-lg px-3 py-1.5 space-y-0.5 ${Number(selectedParty.balance) > 0 ? 'bg-red-50 text-red-700' : Number(selectedParty.balance) < 0 ? 'bg-green-50 text-green-700' : 'bg-gray-50 text-gray-600'}`}>
                  <div>{isSupplier ? 'رصيد المورد الحالي' : 'رصيد العميل الحالي'}: <strong>{money(selectedParty.balance)} ج.م</strong></div>
                  {Number(form.amount) > 0 && (
                    <div>الرصيد المتوقع بعد الشيك: <strong>{(Number(selectedParty.balance) - Number(form.amount)).toLocaleString()} ج.م</strong></div>
                  )}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">المبلغ *</label><input type="number" className="erp-input" required value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></div>
              <div><label className="form-label">تاريخ الاستحقاق *</label><DateInput className="erp-input" required value={form.due_date} onChange={e => setForm({ ...form, due_date: e.target.value })} /></div>
            </div>
            <div><label className="form-label">البنك</label><input className="erp-input" value={form.bank_name} onChange={e => setForm({ ...form, bank_name: e.target.value })} /></div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ</button>
            </div>
          </form>
        </Modal>
      )}

      {bouncing && (
        <Modal title="تسجيل ارتداد الشيك" onClose={() => setBouncing(null)} width="max-w-sm">
          <div className="space-y-3">
            <p className="text-sm text-gray-600">الشيك رقم <strong>{bouncing.check_no}</strong> — {money(bouncing.amount)} ج.م</p>
            <div>
              <label className="form-label">تاريخ الارتداد *</label>
              <DateInput className="erp-input" required value={bounceDate} onChange={e => setBounceDate(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setBouncing(null)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button onClick={confirmBounce} className="erp-btn erp-btn-warning">تأكيد الارتداد</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
