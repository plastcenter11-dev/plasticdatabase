import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { SortTh } from '../components/SortButton';
import { useSort } from '../hooks/useSort';
import { HEADER_SELECT } from '../utils/tableUi';
import { MdAdd, MdDelete, MdEdit, MdSearch, MdCheckCircle, MdDeleteSweep, MdPrint, MdBuild } from 'react-icons/md';
import PostedCorrectionModal from '../components/PostedCorrectionModal';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { useOptions } from '../hooks/useOptions';
import { invoiceTotals, expectedBalance as balanceAfter, round2 } from '../utils/invoiceCalc';
import { todayStr } from '../utils/today';
import { html, printPage } from '../utils/printPage';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';
import QuickAddParty from '../components/QuickAddParty';

const emptyItem = { item_id: '', quantity: '', weight: '', price: '', discount: 0 };
const emptyNewItem = { code: '', name: '', category_id: '', unit: 'كيلو', purchase_price: '', reorder_level: '' };

export default function PurchaseInvoicePage() {
  const { can, isAdmin } = useAuth();
  const { autoTaxRate, typedNumber, needsApproval } = useOptions();
  const [invoices, setInvoices] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [correctingId, setCorrectingId] = useState(null);
  const [editing, setEditing] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [form, setForm] = useState({ supplier_id: '', warehouse_id: '', date: todayStr(), discount: 0, tax_rate: autoTaxRate, invoice_no: '', paid: 0, items: [{ ...emptyItem }] });
  const [newItemRowIdx, setNewItemRowIdx] = useState(null);
  const [newItemForm, setNewItemForm] = useState(emptyNewItem);

  const [page, setPage] = useState(1);
  const [pageInfo, setPageInfo] = useState({ total: 0, pages: 1 });
  const PAGE_SIZE = 25;
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [partyFilter, setPartyFilter] = useState('');
  const [remainFilter, setRemainFilter] = useState('');
  const { sortKey, sortDir, toggleSort, resetSort } = useSort();
  const onSort = (k) => { toggleSort(k); setPage(1); };
  const sort = { sortKey, sortDir, onSort };
  const setFilter = (setter) => (e) => { setter(e.target.value); setPage(1); };
  const anyFilter = !!(search || filterStatus || dateFrom || dateTo || partyFilter || remainFilter || sortKey);
  const clearFilters = () => {
    setSearch(''); setFilterStatus(''); setDateFrom(''); setDateTo(''); setPartyFilter(''); setRemainFilter('');
    resetSort(); setPage(1);
  };

  const loadInvoices = async (opts) => {
    try {
      const r = await api.get('/purchase-invoices', { params: { page, limit: PAGE_SIZE, search: search || undefined, status: filterStatus || undefined, from: dateFrom || undefined, to: dateTo || undefined, party_id: partyFilter || undefined, remaining: remainFilter || undefined, sort: sortKey || undefined, dir: sortKey ? sortDir : undefined } });
      setInvoices(r.data.rows); setPageInfo({ total: r.data.total, pages: r.data.pages });
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  const loadLookups = async () => {
    try {
      const [s, it, wh, cats] = await Promise.all([api.get('/suppliers'), api.get('/items'), api.get('/warehouses'), api.get('/categories')]);
      setSuppliers(s.data); setItems(it.data); setWarehouses(wh.data); setCategories(cats.data);
    } catch { toast.error('خطأ في تحميل البيانات'); }
  };
  const loadData = () => Promise.all([loadInvoices(), loadLookups()]);
  useEffect(() => { loadLookups(); }, []);
  useAutoRefresh(loadInvoices);
  useEffect(() => {
    const t = setTimeout(loadInvoices, search ? 300 : 0);
    return () => clearTimeout(t);
  }, [page, search, filterStatus, dateFrom, dateTo, partyFilter, remainFilter, sortKey, sortDir]);

  const openNewItem = (idx) => {
    const maxId = items.reduce((max, it) => Math.max(max, it.id || 0), 0);
    setNewItemForm({ ...emptyNewItem, code: `ITM-${String(maxId + 1).padStart(4, '0')}` });
    setNewItemRowIdx(idx);
  };

  const saveNewItem = async (e) => {
    e.preventDefault();
    if (!newItemForm.name.trim()) return toast.error('أدخل اسم الصنف');
    try {
      const payload = {
        ...newItemForm,
        purchase_price: Number(newItemForm.purchase_price || 0),
        reorder_level: Number(newItemForm.reorder_level || 0),
        category_id: newItemForm.category_id ? Number(newItemForm.category_id) : null,
      };
      const { data: created } = await api.post('/items', payload);
      setItems(prev => [created, ...prev]);
      updateFormItem(newItemRowIdx, 'item_id', String(created.id));
      toast.success('تمت إضافة الصنف');
      setNewItemRowIdx(null);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ في إضافة الصنف'); }
  };

  const filtered = invoices; // filtered and paged by the server

  const updateFormItem = (idx, field, value) => {
    const fitems = [...form.items];
    fitems[idx] = { ...fitems[idx], [field]: value };
    if (field === 'item_id') { const item = items.find(i => i.id === Number(value)); if (item) fitems[idx].price = item.purchase_price; }
    setForm({ ...form, items: fitems });
  };
  const addFormItem = () => setForm({ ...form, items: [...form.items, { ...emptyItem }] });
  const removeFormItem = (idx) => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) });

  // the totals math lives in utils/invoiceCalc.js (unit-tested)
  const calcGross = () => invoiceTotals(form.items, form).gross;
  const calcSubtotal = () => invoiceTotals(form.items, form).subtotal;
  const calcDiscountAmount = () => invoiceTotals(form.items, form).discount;
  const calcTax = () => invoiceTotals(form.items, form).tax;
  const calcTotal = () => invoiceTotals(form.items, form).total;

  // Same preview the cash receipt / payment forms give: the supplier's balance now, and after this
  // invoice (its total, minus what is paid with it).
  const selectedParty = suppliers.find(p => p.id === Number(form.supplier_id));
  const invoiceTotal = calcTotal();
  const expectedBalance = selectedParty ? balanceAfter(selectedParty.balance, calcTotal(), form.paid) : null;
  const balanceTone = (v) => (Number(v) > 0 ? 'bg-red-50 text-red-700' : Number(v) < 0 ? 'bg-green-50 text-green-700' : 'bg-gray-50 text-gray-600');

  // Stock only moves when the invoice has a warehouse, so it's required as soon as
  // any line is a stockable item (service/fee-only invoices don't need one).
  const needsWarehouse = form.items.some(i => items.find(m => m.id === Number(i.item_id))?.is_stockable);

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setEditing(null); setForm({ supplier_id: '', warehouse_id: '', date: todayStr(), discount: 0, tax_rate: autoTaxRate, invoice_no: '', paid: 0, items: [{ ...emptyItem }] }); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.supplier_id) return toast.error('اختر المورد');
    // everything is priced by weight, so the weight is what a line must have; the roll count is optional
    if (form.items.some(i => !i.item_id || !(Number(i.weight) > 0))) return toast.error('أكمل بيانات الأصناف (الصنف والوزن)');
    if (needsWarehouse && !form.warehouse_id) return toast.error('اختر المخزن');
    const subtotal = calcSubtotal(), discAmt = calcDiscountAmount(), taxAmt = calcTax(), total = calcTotal(), paid = Number(form.paid || 0);
    // a payment larger than the invoice is usually a typo (an extra digit), so ask first
    if (paid > total && !window.confirm(`المدفوع (${paid.toLocaleString()}) أكبر من إجمالي الفاتورة (${total.toLocaleString()}). هل أنت متأكد؟`)) return;
    const payload = {
      supplier_id: Number(form.supplier_id), warehouse_id: form.warehouse_id ? Number(form.warehouse_id) : null, date: form.date, invoice_no: typedNumber ? form.invoice_no : undefined, subtotal, discount: discAmt, tax_rate: Number(form.tax_rate), tax_amount: taxAmt, total, paid, remaining: total - paid,
      items: form.items.map(i => { const wt = Number(i.weight || 0), pr = Number(i.price || 0), disc = wt * pr * (Number(i.discount || 0) / 100); return { item_id: Number(i.item_id), quantity: Number(i.quantity), weight: wt, price: pr, discount: Number(i.discount || 0), total: round2(wt * pr - disc) }; })
    };
    try {
      if (editing) { await api.put(`/purchase-invoices/${editing.id}`, payload); toast.success('تم تحديث الفاتورة'); }
      else { await api.post('/purchase-invoices', payload); toast.success('تمت إضافة الفاتورة'); }
      loadData(); if (editing) setShowModal(false); else saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const openEdit = (inv) => {
    setEditing(inv);
    setForm({
      supplier_id: String(inv.supplier_id), warehouse_id: String(inv.warehouse_id || ''), date: inv.date,
      discount: Number(inv.discount || 0), tax_rate: inv.tax_rate, invoice_no: inv.invoice_no, paid: inv.paid,
      items: (inv.items || []).map(i => ({ item_id: String(i.item_id), quantity: i.quantity, weight: i.weight || '', price: i.price, discount: i.discount || 0 })),
    });
    setShowModal(true);
  };

  const handleApprove = async (id) => {
    try { await api.post(`/purchase-invoices/${id}/approve`); toast.success('تم اعتماد الفاتورة'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handlePost = async (id) => {
    if (!window.confirm('ترحيل الفاتورة؟')) return;
    try { await api.post(`/purchase-invoices/${id}/post`); toast.success('تم الترحيل'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذه الفاتورة؟')) return;
    try { await api.delete(`/purchase-invoices/${id}`); toast.success('تم الحذف'); setSelectedIds(s => s.filter(x => x !== id)); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const toggleSelect = (id) => setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  // only drafts can be deleted; a posted invoice has already moved stock and balances
  const drafts = filtered.filter(i => i.status === 'draft');
  const toggleSelectAll = () => setSelectedIds(selectedIds.length === drafts.length ? [] : drafts.map(i => i.id));

  const handleBulkDelete = async () => {
    if (!selectedIds.length || !window.confirm(`حذف ${selectedIds.length} فاتورة؟`)) return;
    try { await api.post('/purchase-invoices/bulk-delete', { ids: selectedIds }); toast.success(`تم حذف ${selectedIds.length} فاتورة`); setSelectedIds([]); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handlePrint = (inv) => {
    const sup = inv.Supplier?.name || '-';
    const invItems = inv.items || [];
    const printContent = html`<html dir="rtl"><head><title>فاتورة ${inv.invoice_no}</title>
    <style>body{font-family:Cairo,sans-serif;padding:40px;direction:rtl}h1{font-size:22px;text-align:center}
    .info{display:flex;justify-content:space-between;margin:20px 0;font-size:14px}
    table{width:100%;border-collapse:collapse;margin:20px 0}th,td{border:1px solid #333;padding:8px;text-align:right}
    th{background:#f0f0f0}.totals{margin-top:15px;text-align:left;font-size:14px}.totals div{margin:4px 0}.total-line{font-size:18px;font-weight:bold}</style></head><body>
    <h1>فاتورة شراء</h1>
    <div class="info"><span>رقم الفاتورة: <strong>${inv.invoice_no}</strong></span><span>المورد: <strong>${sup}</strong></span><span>التاريخ: ${fmtDate(inv.date)}</span></div>
    <table><thead><tr><th>#</th><th>الصنف</th><th>الوزن (كجم)</th><th>العدد</th><th>السعر</th><th>الخصم</th><th>الإجمالي</th></tr></thead>
    <tbody>${invItems.map((item, i) => html`<tr><td>${i+1}</td><td>${item.Item?.name || '-'}</td><td>${Number(item.weight || 0) > 0 ? Number(item.weight).toLocaleString() : '—'}</td><td>${Number(item.quantity).toLocaleString()}</td><td>${money(item.price)}</td><td>${Number(item.discount) ? `${Number(item.discount)}%` : "—"}</td><td>${money(item.total)}</td></tr>`)}</tbody></table>
    <div class="totals">
    <div>الإجمالي قبل الخصم والضريبة: ${money(inv.subtotal)} ج.م</div>
    ${Number(inv.discount || 0) > 0 ? html`<div>الخصم: - ${Number(inv.discount).toLocaleString()} ج.م</div>` : ''}
    ${Number(inv.tax_amount || 0) > 0 ? html`<div>الضريبة (${inv.tax_rate}%): + ${money(inv.tax_amount)} ج.م</div>` : ''}
    <div class="total-line">الإجمالي: ${money(inv.total)} ج.م</div>
    </div></body></html>`;
    printPage(printContent);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">فواتير الشراء</h1>
        <div className="flex gap-2">
          {selectedIds.length > 0 && can('purchase_invoices', 'delete') && <button onClick={handleBulkDelete} className="erp-btn erp-btn-danger flex items-center gap-1"><MdDeleteSweep size={20} /> حذف المحدد ({selectedIds.length})</button>}
          {can('purchase_invoices', 'create') && <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> فاتورة جديدة</button>}
        </div>
      </div>

      <div className="flex gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]"><MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} /><input className="erp-input pr-10" placeholder="بحث..." value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} /></div>
        <label className="flex items-center gap-1 text-sm text-gray-500">من <DateInput className="erp-input w-auto" value={dateFrom} onChange={setFilter(setDateFrom)} /></label>
        <label className="flex items-center gap-1 text-sm text-gray-500">إلى <DateInput className="erp-input w-auto" value={dateTo} onChange={setFilter(setDateTo)} /></label>
        {anyFilter && <button type="button" onClick={clearFilters} className="erp-btn erp-btn-outline">مسح الفلاتر</button>}
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr>
            <th><input type="checkbox" checked={selectedIds.length === drafts.length && drafts.length > 0} onChange={toggleSelectAll} /></th>
            <SortTh column="invoice_no" sort={sort}>رقم الفاتورة</SortTh>
            <SortTh column="date" sort={sort}>التاريخ</SortTh>
            <SortTh column="party" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[130px]`} value={partyFilter} onChange={setFilter(setPartyFilter)}><option value="">المورد</option>{suppliers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></SortTh>
            <SortTh column="total" sort={sort}>الإجمالي</SortTh>
            <SortTh column="paid" sort={sort}>المدفوع</SortTh>
            <SortTh column="remaining" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[100px]`} value={remainFilter} onChange={setFilter(setRemainFilter)}><option value="">المتبقي</option><option value="open">عليه متبقي</option><option value="paid">مسدد</option></SearchableSelect></SortTh>
            <SortTh column="status" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[100px]`} value={filterStatus} onChange={setFilter(setFilterStatus)}><option value="">الحالة</option><option value="draft">مسودة</option><option value="posted">مرحّلة</option></SearchableSelect></SortTh>
            <th>إجراءات</th>
          </tr></thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={9} className="text-center py-8 text-gray-400">لا توجد فواتير</td></tr>}
            {filtered.map(inv => (
              <tr key={inv.id} className={selectedIds.includes(inv.id) ? 'bg-blue-50' : ''}>
                <td>{inv.status === 'draft' && <input type="checkbox" checked={selectedIds.includes(inv.id)} onChange={() => toggleSelect(inv.id)} />}</td>
                <td className="font-mono text-sm">{inv.invoice_no}</td>
                <td className="whitespace-nowrap">{fmtDate(inv.date)}</td>
                <td className="font-medium">{inv.Supplier?.name || '-'}</td>
                <td className="font-bold whitespace-nowrap">{money(inv.total)} ج.م</td>
                <td className="text-green-600 whitespace-nowrap">{money(inv.paid)} ج.م</td>
                <td className={`whitespace-nowrap ${Number(inv.remaining) > 0 ? 'text-red-600 font-bold' : 'text-green-600'}`}>{money(inv.remaining)} ج.م</td>
                <td>{inv.status === 'draft' ? <span className="badge badge-yellow">مسودة</span> : <span className="badge badge-green">مرحّلة</span>}</td>
                <td>
                  <div className="flex gap-1">
                    {needsApproval && inv.status === 'draft' && !inv.approved_at && isAdmin() && <button onClick={() => handleApprove(inv.id)} className="erp-btn erp-btn-warning py-1 px-2 text-xs">اعتماد</button>}
                    {needsApproval && inv.status === 'draft' && inv.approved_at && <span className="badge badge-green">معتمدة</span>}
                    {inv.status === 'draft' && can('purchase_invoices', 'edit') && <button onClick={() => handlePost(inv.id)} className="erp-btn erp-btn-success py-1 px-2 text-xs flex items-center gap-1"><MdCheckCircle size={14} /> ترحيل</button>}
                    {inv.status === 'draft' && can('purchase_invoices', 'edit') && <button onClick={() => openEdit(inv)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>}
                    {inv.status === 'posted' && can('purchase_invoices', 'correct') && <button onClick={() => setCorrectingId(inv.id)} title="تصحيح التاريخ أو السعر" className="erp-btn erp-btn-outline py-1 px-2 text-xs flex items-center gap-1"><MdBuild size={14} /> تصحيح</button>}
                    <button onClick={() => handlePrint(inv)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdPrint size={14} /></button>
                    {inv.status === 'draft' && can('purchase_invoices', 'delete') && <button onClick={() => handleDelete(inv.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {pageInfo.pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button className="erp-btn erp-btn-outline py-1 px-3" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>السابق</button>
          <span>صفحة {page} من {pageInfo.pages} — {pageInfo.total.toLocaleString()} فاتورة</span>
          <button className="erp-btn erp-btn-outline py-1 px-3" disabled={page >= pageInfo.pages} onClick={() => setPage(p => p + 1)}>التالي</button>
        </div>
      )}

      {correctingId && <PostedCorrectionModal kind="purchase" invoiceId={correctingId} onClose={() => setCorrectingId(null)} onDone={() => { setCorrectingId(null); loadData(); }} />}

      {showModal && (
        <Modal title={editing ? 'تعديل فاتورة شراء' : 'فاتورة شراء جديدة'} onClose={() => setShowModal(false)} width="max-w-6xl">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div><label className="form-label flex items-center justify-between gap-2">المورد * <QuickAddParty kind="supplier" onCreated={s => { setSuppliers(prev => [s, ...prev]); setForm(f => ({ ...f, supplier_id: String(s.id) })); }} /></label><SearchableSelect className="erp-input" required value={form.supplier_id} onChange={e => setForm({ ...form, supplier_id: e.target.value })}><option value="">— اختر —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</SearchableSelect></div>
              <div><label className="form-label">المخزن{needsWarehouse ? ' *' : ''}</label><SearchableSelect className="erp-input" value={form.warehouse_id} onChange={e => setForm({ ...form, warehouse_id: e.target.value })}><option value="">— اختر —</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</SearchableSelect></div>
              {typedNumber && <div><label className="form-label">رقم الفاتورة *</label><input className="erp-input" required value={form.invoice_no || ''} onChange={e => setForm({ ...form, invoice_no: e.target.value })} /></div>}
              <div><label className="form-label">التاريخ *</label><DateInput className="erp-input" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            {selectedParty && (
              <div className={`text-sm rounded-lg px-3 py-1.5 flex flex-wrap gap-x-8 gap-y-0.5 ${balanceTone(selectedParty.balance)}`}>
                <span>رصيد المورد الحالي: <strong>{money(selectedParty.balance)} ج.م</strong></span>
                {invoiceTotal > 0 && <span>الرصيد المتوقع بعد الفاتورة: <strong>{expectedBalance.toLocaleString()} ج.م</strong></span>}
              </div>
            )}
            <div>
              <div className="flex items-center justify-between mb-2"><label className="form-label mb-0">الأصناف</label><button type="button" onClick={addFormItem} className="erp-btn erp-btn-outline py-1 px-2 text-xs">+ صنف</button></div>
              <table className="erp-table">
                <thead><tr><th>الصنف</th><th>الوزن (كجم)</th><th>العدد</th><th>السعر</th><th>خصم %</th><th>الإجمالي</th><th></th></tr></thead>
                <tbody>{form.items.map((item, idx) => {
                  const lineTotal = (Number(item.weight) || 0) * (Number(item.price) || 0) * (1 - (Number(item.discount || 0) / 100));
                  return (<tr key={idx}>
                    <td className="min-w-[300px]">
                      <div className="flex gap-1">
                        <SearchableSelect className="erp-input py-1 flex-1 min-w-0" value={item.item_id} onChange={e => updateFormItem(idx, 'item_id', e.target.value)}><option value="">اختر صنف</option>{items.map(m => <option key={m.id} value={m.id}>{m.code} - {m.name}</option>)}</SearchableSelect>
                        <button type="button" title="إضافة صنف جديد" onClick={() => openNewItem(idx)} className="border border-primary text-primary hover:bg-primary/10 rounded py-1 px-1.5 shrink-0 flex items-center gap-0.5 cursor-pointer text-[10px] leading-none whitespace-nowrap"><MdAdd size={12} /> صنف جديد</button>
                      </div>
                    </td>
                    <td><input type="number" step="0.01" className="erp-input py-1 w-24" placeholder="0.00" value={item.weight} onChange={e => updateFormItem(idx, 'weight', e.target.value)} /></td>
                    <td><input type="number" className="erp-input py-1 w-20" placeholder="0" value={item.quantity} onChange={e => updateFormItem(idx, 'quantity', e.target.value)} /></td>
                    <td><input type="number" step="0.01" className="erp-input py-1 w-20" value={item.price} onChange={e => updateFormItem(idx, 'price', e.target.value)} /></td>
                    <td><input type="number" className="erp-input py-1 w-20" value={item.discount} onChange={e => updateFormItem(idx, 'discount', e.target.value)} /></td>
                    <td className="font-bold">{lineTotal.toLocaleString()}</td>
                    <td>{form.items.length > 1 && <button type="button" onClick={() => removeFormItem(idx)} className="text-red-500 text-xs cursor-pointer">حذف</button>}</td>
                  </tr>);
                })}</tbody>
              </table>
            </div>
            <div className="grid grid-cols-4 gap-3">
              <div><label className="form-label">خصم الفاتورة (مبلغ)</label><input type="number" min="0" step="0.01" className="erp-input" value={form.discount} onChange={e => setForm({ ...form, discount: e.target.value })} /></div>
              <div><label className="form-label">نسبة الضريبة %</label><input type="number" className="erp-input" value={form.tax_rate} onChange={e => setForm({ ...form, tax_rate: e.target.value })} /></div>
              <div><label className="form-label">المدفوع</label><input type="number" className="erp-input" value={form.paid} onChange={e => setForm({ ...form, paid: e.target.value })} /></div>
              <div className="flex flex-col justify-end gap-1">
                {(Number(form.discount) > 0 || Number(form.tax_rate) > 0) && (
                  <div className="text-xs text-gray-500 mb-1 space-y-0.5">
                    {Number(form.discount) > 0 && <div className="text-red-500">خصم: - {calcDiscountAmount().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</div>}
                    {Number(form.tax_rate) > 0 && <div className="text-green-600">ضريبة ({form.tax_rate}%): + {calcTax().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</div>}
                  </div>
                )}
                <p className="text-lg font-bold text-primary">{calcTotal().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</p>
              </div>
            </div>
            <div className="flex gap-6 justify-end text-sm border-t pt-3">
              <span>إجمالي الأصناف (قبل خصم الأصناف): <strong>{calcGross().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
              {(calcGross() - calcSubtotal()) > 0 && <span className="text-orange-500">خصم الأصناف: <strong>- {(calcGross() - calcSubtotal()).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ج.م</span>}
              {Number(form.discount) > 0 && <span className="text-red-500">خصم الفاتورة: <strong>- {calcDiscountAmount().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ج.م</span>}
              {Number(form.tax_rate) > 0 && <span className="text-green-600">الضريبة ({form.tax_rate}%): <strong>+ {calcTax().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ج.م</span>}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ</button>
            </div>
          </form>
        </Modal>
      )}

      {newItemRowIdx !== null && (
        <Modal title="صنف جديد" onClose={() => setNewItemRowIdx(null)} width="max-w-md" zIndex={60}>
          <form onSubmit={saveNewItem} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">الكود *</label><input className="erp-input" required value={newItemForm.code} onChange={e => setNewItemForm({ ...newItemForm, code: e.target.value })} /></div>
              <div><label className="form-label">القسم</label><SearchableSelect className="erp-input" value={newItemForm.category_id} onChange={e => setNewItemForm({ ...newItemForm, category_id: e.target.value })}><option value="">— بدون قسم —</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></div>
            </div>
            <div><label className="form-label">اسم الصنف *</label><input className="erp-input" required value={newItemForm.name} onChange={e => setNewItemForm({ ...newItemForm, name: e.target.value })} /></div>
            <div className="grid grid-cols-3 gap-3">
              <div><label className="form-label">الوحدة</label><select className="erp-input" value={newItemForm.unit} onChange={e => setNewItemForm({ ...newItemForm, unit: e.target.value })}><option value="كيلو">كيلو</option><option value="قطعة">قطعة</option><option value="-">-</option></select></div>
              <div><label className="form-label">سعر الشراء</label><input type="number" step="0.01" className="erp-input" value={newItemForm.purchase_price} onChange={e => setNewItemForm({ ...newItemForm, purchase_price: e.target.value })} /></div>
              <div><label className="form-label">حد الطلب</label><input type="number" className="erp-input" value={newItemForm.reorder_level} onChange={e => setNewItemForm({ ...newItemForm, reorder_level: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setNewItemRowIdx(null)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ واختيار</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
