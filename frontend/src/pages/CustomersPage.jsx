import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { SortTh } from '../components/SortButton';
import { useSort, sortRows } from '../hooks/useSort';
import { HEADER_SELECT } from '../utils/tableUi';
import { MdAdd, MdEdit, MdDelete, MdSearch } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';
import { money } from '../utils/money';
import NameHint, { usePartyLists, confirmDuplicate } from '../components/NameHint';

const emptyForm = { name: '', phone: '', address: '', sales_rep: '', credit_limit: '', is_active: true };

export default function CustomersPage() {
  const { can } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [search, setSearch] = useState('');
  const [nameFilter, setNameFilter] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const { sortKey, sortDir, toggleSort, resetSort } = useSort();
  const sort = { sortKey, sortDir, onSort: toggleSort };
  const anyFilter = !!(search || nameFilter || balanceFilter || statusFilter || sortKey);
  const clearFilters = () => { setSearch(''); setNameFilter(''); setBalanceFilter(''); setStatusFilter(''); resetSort(); };
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const partyLists = usePartyLists(showModal && !editing);
  const [form, setForm] = useState(emptyForm);
  const [employees, setEmployees] = useState([]);
  useEffect(() => { api.get('/employees').then(r => setEmployees(r.data)).catch(() => {}); }, []);

  const loadData = async (opts) => {
    try { setCustomers((await api.get('/customers')).data); }
    catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const balanceState = (c) => (Number(c.balance) > 0 ? 'debit' : Number(c.balance) < 0 ? 'credit' : 'zero');
  const matched = customers.filter(c =>
    (!search || c.name.includes(search) || (c.phone || '').includes(search)) &&
    (!nameFilter || String(c.id) === nameFilter) &&
    (!balanceFilter || balanceState(c) === balanceFilter) &&
    (!statusFilter || (statusFilter === 'active') === !!c.is_active));
  const sortVal = (c, key) => {
    switch (key) {
      case 'name': return c.name;
      case 'phone': return c.phone;
      case 'balance': return Number(c.balance);
      case 'credit_limit': return Number(c.credit_limit);
      case 'status': return c.is_active ? 1 : 0;
      default: return null;
    }
  };
  const filtered = sortRows(matched, sortKey, sortDir, sortVal);
  const paged = usePaged(filtered, [search, nameFilter, balanceFilter, statusFilter, sortKey, sortDir]);

  const openAdd = () => { setEditing(null); setForm(emptyForm); setShowModal(true); };
  const openEdit = (c) => {
    setEditing(c);
    setForm({ name: c.name, phone: c.phone || '', address: c.address || '', sales_rep: c.sales_rep || '', credit_limit: c.credit_limit, is_active: c.is_active });
    setShowModal(true);
  };

  const handleSave = async (e) => {
    if (!editing && !confirmDuplicate(form.name, partyLists.customers, 'عميل')) { e.preventDefault(); return; }
    e.preventDefault();
    try {
      const payload = { ...form, credit_limit: Number(form.credit_limit || 0) };
      if (editing) { await api.put(`/customers/${editing.id}`, payload); toast.success('تم تحديث العميل'); }
      else { await api.post('/customers', payload); toast.success('تمت إضافة العميل'); }
      loadData(); if (editing) setShowModal(false); else saveAndNew(() => setShowModal(false), openAdd);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('هل أنت متأكد من حذف هذا العميل؟')) return;
    try { await api.delete(`/customers/${id}`); toast.success('تم حذف العميل'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  // the same party is also a supplier: one record in each list, linked (the statement screen shows them as one account)
  const canLink = can('customers', 'edit') && can('suppliers', 'create');
  const makeSupplier = async (c) => {
    if (!window.confirm(`إضافة «${c.name}» كمورد كمان؟\nهيتعمل له حساب مورد بنفس الاسم ويتربط بحساب العميل، وبعدها تقدر تشتري منه وتشوف كشف حساب واحد للاتنين.`)) return;
    try { await api.post(`/parties/customer/${c.id}/make-supplier`); toast.success('تم، وبقى مورد كمان'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };
  const unlink = async (c) => {
    if (!window.confirm(`فك الربط بين العميل «${c.name}» وحساب المورد؟\nالحسابين وكل حركاتهم تفضل زي ما هي، بس هيرجعوا حسابين منفصلين في كشف الحساب.`)) return;
    try { await api.post(`/parties/customer/${c.id}/unlink`); toast.success('تم فك الربط'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const totalBalance = customers.reduce((sum, c) => sum + Number(c.balance || 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">تعريف عملاء</h1>
        {can('customers', 'create') && <button onClick={openAdd} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> إضافة عميل</button>}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="stat-card"><p className="text-sm text-gray-500">عدد العملاء</p><p className="text-lg font-bold">{customers.length}</p></div>
        <div className="stat-card"><p className="text-sm text-gray-500">إجمالي الأرصدة</p><p className="text-lg font-bold text-primary">{totalBalance.toLocaleString()} ج.م</p></div>
        <div className="stat-card"><p className="text-sm text-gray-500">نشط / غير نشط</p><p className="text-lg font-bold">{customers.filter(c => c.is_active).length} / {customers.filter(c => !c.is_active).length}</p></div>
      </div>

      <div className="flex gap-3 flex-wrap items-center">
        <div className="relative max-w-sm flex-1 min-w-[200px]">
          <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
          <input className="erp-input pr-10" placeholder="بحث بالاسم أو الهاتف..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {anyFilter && <button type="button" onClick={clearFilters} className="erp-btn erp-btn-outline">مسح الفلاتر</button>}
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr>
            <th>#</th>
            <SortTh column="name" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[150px]`} value={nameFilter} onChange={e => setNameFilter(e.target.value)}><option value="">اسم العميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></SortTh>
            <SortTh column="phone" sort={sort}>الهاتف</SortTh>
            <th>المندوب</th>
            <th>العنوان</th>
            <SortTh column="balance" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[110px]`} value={balanceFilter} onChange={e => setBalanceFilter(e.target.value)}><option value="">الرصيد</option><option value="debit">مدين (عليه)</option><option value="credit">دائن (له)</option><option value="zero">صفر</option></SearchableSelect></SortTh>
            <SortTh column="credit_limit" sort={sort}>حد الائتمان</SortTh>
            <SortTh column="status" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[100px]`} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}><option value="">الحالة</option><option value="active">نشط</option><option value="inactive">غير نشط</option></SearchableSelect></SortTh>
            <th>إجراءات</th>
          </tr></thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={9} className="text-center py-8 text-gray-400">لا يوجد عملاء</td></tr>}
            {paged.rows.map((c, i) => (
              <tr key={c.id}>
                <td className="text-gray-400">{paged.start + i + 1}</td>
                <td className="font-medium">{c.name}{c.supplier_id && <span className="badge badge-blue mr-2 text-xs">مورد أيضًا</span>}</td>
                <td className="font-mono text-sm">{c.phone}</td>
                <td className="text-sm">{c.sales_rep}</td>
                <td className="text-gray-600 text-sm">{c.address}</td>
                <td className={Number(c.balance) > 0 ? 'text-red-600 font-bold' : 'text-green-600'}>{money(c.balance)} ج.م</td>
                <td>{Number(c.credit_limit).toLocaleString()} ج.م</td>
                <td>{c.is_active ? <span className="badge badge-green">نشط</span> : <span className="badge badge-gray">غير نشط</span>}</td>
                <td>
                  <div className="flex gap-1">
                    {can('customers', 'edit') && <button onClick={() => openEdit(c)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>}
                    {canLink && (c.supplier_id
                      ? <button onClick={() => unlink(c)} className="erp-btn erp-btn-outline py-1 px-2 text-xs whitespace-nowrap">فك الربط</button>
                      : <button onClick={() => makeSupplier(c)} className="erp-btn erp-btn-outline py-1 px-2 text-xs whitespace-nowrap">إضافة كمورد</button>)}
                    {can('customers', 'delete') && <button onClick={() => handleDelete(c.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="عميل" />
      </div>

      {showModal && (
        <Modal title={editing ? 'تعديل عميل' : 'إضافة عميل'} onClose={() => setShowModal(false)} width="max-w-lg">
          <form onSubmit={handleSave} className="space-y-3">
            <div><label className="form-label">اسم العميل *</label><input className="erp-input" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />{!editing && <NameHint name={form.name} lists={[{ label: 'عميل', records: partyLists.customers }, { label: 'مورد', records: partyLists.suppliers, other: true }]} />}</div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">الهاتف</label><input className="erp-input" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
              <div><label className="form-label">حد الائتمان</label><input type="number" className="erp-input" value={form.credit_limit} onChange={e => setForm({ ...form, credit_limit: e.target.value })} /></div>
            </div>
            <div><label className="form-label">مندوب البيع</label><input className="erp-input" list="sales-rep-employees" value={form.sales_rep} onChange={e => setForm({ ...form, sales_rep: e.target.value })} /><datalist id="sales-rep-employees">{employees.filter(e => e.is_active).map(e => <option key={e.id} value={e.name} />)}</datalist></div>
            <div><label className="form-label">العنوان</label><input className="erp-input" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} /></div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="is_active" checked={form.is_active} onChange={e => setForm({ ...form, is_active: e.target.checked })} />
              <label htmlFor="is_active" className="text-sm text-gray-700">عميل نشط</label>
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
