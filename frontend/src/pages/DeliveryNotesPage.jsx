import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { useLocation } from 'react-router-dom';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { SortTh } from '../components/SortButton';
import { useSort } from '../hooks/useSort';
import { HEADER_SELECT } from '../utils/tableUi';
import { MdAdd, MdEdit, MdSearch, MdReceipt, MdPrint, MdDelete } from 'react-icons/md';
import api from '../api/axios';
import { shortageWarnings, negativeWarnings, confirmWarnings } from '../utils/stockWarnings';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import useServerList from '../hooks/useServerList';
import Pager from '../components/Pager';
import { html, printPage } from '../utils/printPage';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import QuickAddParty from '../components/QuickAddParty';
import QuickAddItem from '../components/QuickAddItem';

const emptyItem = { item_id: '', item_name: '', item_code: '', net_weight: '', batch_no: '', roll_count: '', core_weight: '', wood_weight: '', stretch_weight: '', gross_weight: '', product_description: '' };

function numberToArabicWords(num) {
  if (!num) return '';
  const ones = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
  const teens = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
  const tens = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
  const hundreds = ['', 'مائة', 'مئتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

  function belowThousand(n) {
    if (n === 0) return '';
    const parts = [];
    const h = Math.floor(n / 100);
    const remainder = n % 100;
    if (h > 0) parts.push(hundreds[h]);
    if (remainder >= 10 && remainder <= 19) {
      parts.push(teens[remainder - 10]);
    } else {
      const t = Math.floor(remainder / 10);
      const o = remainder % 10;
      if (o > 0 && t > 0) parts.push(ones[o] + ' و' + tens[t]);
      else if (o > 0) parts.push(ones[o]);
      else if (t > 0) parts.push(tens[t]);
    }
    return parts.join(' و');
  }

  const kg = Math.floor(num);
  const grams = Math.round((num - kg) * 1000);
  let result = '';
  if (kg >= 1000) {
    const t = Math.floor(kg / 1000);
    const r = kg % 1000;
    result = t === 1 ? 'طن' : t === 2 ? 'طنان' : belowThousand(t) + ' طن';
    if (r > 0) result += ' و' + belowThousand(r) + ' كيلو';
  } else {
    result = belowThousand(kg) + ' كيلو';
  }
  if (grams > 0) result += ' و' + belowThousand(grams) + ' جرام';
  return result;
}

export default function DeliveryNotesPage() {
  const location = useLocation();
  const { can } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [allItems, setAllItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);

  const loadLookups = async (opts) => {
    try {
      const [c, it, wh] = await Promise.all([api.get('/customers'), api.get('/items'), api.get('/warehouses')]);
      setCustomers(c.data); setAllItems(it.data); setWarehouses(wh.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadLookups(); }, []);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [customerFilter, setCustomerFilter] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const { sortKey, sortDir, toggleSort, resetSort } = useSort();
  const sort = { sortKey, sortDir, onSort: toggleSort };
  const anyFilter = !!(search || filterStatus || dateFrom || dateTo || customerFilter || itemFilter || sortKey);
  const clearFilters = () => { setSearch(''); setFilterStatus(''); setDateFrom(''); setDateTo(''); setCustomerFilter(''); setItemFilter(''); resetSort(); };
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(null);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceWarehouseId, setInvoiceWarehouseId] = useState('');
  const [deliverPrices, setDeliverPrices] = useState([]);
  const [deliverCustomerId, setDeliverCustomerId] = useState(null);
  const [useCash, setUseCash] = useState(false);
  const [cashAmount, setCashAmount] = useState('');
  const [cashDate, setCashDate] = useState('');
  const [useCheck, setUseCheck] = useState(false);
  const [checkAmount, setCheckAmount] = useState('');
  const [checkDate, setCheckDate] = useState('');
  const [checkNo, setCheckNo] = useState('');
  const [checkDueDate, setCheckDueDate] = useState('');
  const [checkBank, setCheckBank] = useState('');
  const [form, setForm] = useState({ customer_id: '', date: todayStr(), driver_name: '', car_no: '', items: [{ ...emptyItem }] });

  useEffect(() => {
    if (location.state?.openNew) {
      const cid = location.state.customerId || '';
      setForm({ customer_id: String(cid), date: todayStr(), driver_name: '', car_no: '', items: [{ ...emptyItem }] });
      setShowModal(true);
      window.history.replaceState({}, '');
    }
  }, []);

  // the notes themselves stay on the server: this asks for the page on screen, filtered and sorted there
  const list = useServerList('/delivery-notes', {
    search, status: filterStatus, from: dateFrom, to: dateTo, party_id: customerFilter, item_id: itemFilter,
    sort: sortKey, dir: sortKey ? sortDir : '',
  });
  // after a save or a delete, and every little while, the lists are fetched again
  const loadData = (opts) => Promise.all([loadLookups(opts), list.reload(opts)]);
  useAutoRefresh(loadData);

  const getCustomerName = (id) => customers.find(c => c.id === id)?.name || '-';


  const updateItem = (idx, field, value) => {
    const items = [...form.items];
    items[idx] = { ...items[idx], [field]: value };
    if (field === 'item_id') {
      const item = allItems.find(i => i.id === Number(value));
      if (item) { items[idx].item_name = item.name; items[idx].item_code = item.code; }
    }
    if (field === 'gross_weight_manual') {
      items[idx].gross_weight = value;
    } else if (field !== 'gross_weight') {
      const nw = Number(items[idx].net_weight || 0);
      const cw = Number(items[idx].core_weight || 0) * Number(items[idx].roll_count || 0);
      const ww = Number(items[idx].wood_weight || 0);
      const sw = Number(items[idx].stretch_weight || 0);
      items[idx].gross_weight = Math.round((nw + cw + ww + sw) * 10) / 10;
    }
    setForm({ ...form, items });
  };

  const addItem = () => setForm({ ...form, items: [...form.items, { ...emptyItem }] });
  const removeItem = (idx) => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) });

  // this customer's earlier delivery notes, newest first, to start a new note from one of them
  const [earlier, setEarlier] = useState({ customer: '', notes: [] });
  useEffect(() => {
    const customer = String(form.customer_id || '');
    if (!showModal || !customer) return undefined;
    let stale = false;
    api.get('/delivery-notes', { params: { party_id: customer, page: 1, limit: 15 } })
      .then(r => { if (!stale) setEarlier({ customer, notes: r.data.rows }); }).catch(() => {});
    return () => { stale = true; };
  }, [showModal, form.customer_id]);
  const previousNotes = earlier.customer === String(form.customer_id || '') ? earlier.notes : [];
  const noteKg = (n) => (n.items || []).reduce((sum, i) => sum + Number(i.net_weight || 0), 0);

  // copy the lines of an earlier note into the form (new batch numbers are typed again); the date stays today
  const copyFromNote = (noteId) => {
    const note = previousNotes.find(n => String(n.id) === String(noteId));
    if (!note) return;
    if (form.items.some(i => i.item_id || i.net_weight) && !window.confirm('استبدال الأصناف الحالية بأصناف الإذن المختار؟')) return;
    setForm(f => ({
      ...f,
      driver_name: f.driver_name || note.driver_name || '', car_no: f.car_no || note.car_no || '',
      items: (note.items || []).map(i => ({
        item_id: String(i.item_id), item_name: i.Item?.name || '', item_code: i.Item?.code || '',
        net_weight: i.net_weight, batch_no: '', roll_count: i.roll_count || '',
        core_weight: i.core_weight || '', wood_weight: i.wood_weight || '',
        stretch_weight: i.stretch_weight || '', gross_weight: i.gross_weight || '',
        product_description: i.product_description || '',
      })),
    }));
  };

  const openEdit = (note) => {
    setEditing(note);
    setForm({
      customer_id: String(note.customer_id), date: note.date,
      driver_name: note.driver_name || '', car_no: note.car_no || '',
      items: (note.items || []).map(i => ({
        item_id: String(i.item_id), item_name: i.Item?.name || '', item_code: i.Item?.code || '',
        net_weight: i.net_weight, batch_no: i.batch_no || '', roll_count: i.roll_count || '',
        core_weight: i.core_weight || '', wood_weight: i.wood_weight || '',
        stretch_weight: i.stretch_weight || '', gross_weight: i.gross_weight || '',
        product_description: i.product_description || '',
      })),
    });
    setShowModal(true);
  };

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm({ customer_id: '', date: todayStr(), driver_name: '', car_no: '', items: [{ ...emptyItem }] }); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.customer_id) return toast.error('اختر العميل');
    if (form.items.some(i => !i.item_id || !i.net_weight)) return toast.error('أكمل بيانات الأصناف');

    const payload = {
      customer_id: Number(form.customer_id), date: form.date,
      driver_name: form.driver_name, car_no: form.car_no,
      items: form.items.map(i => ({
        item_id: Number(i.item_id), net_weight: Number(i.net_weight),
        batch_no: i.batch_no || '', roll_count: Number(i.roll_count || 0),
        core_weight: Number(i.core_weight || 0), wood_weight: Number(i.wood_weight || 0),
        stretch_weight: Number(i.stretch_weight || 0), gross_weight: Number(i.gross_weight || 0),
        product_description: i.product_description || '',
      }))
    };

    try {
      if (editing) {
        await api.put(`/delivery-notes/${editing.id}`, payload);
        toast.success('تم تحديث إذن التسليم');
      } else {
        await api.post('/delivery-notes', payload);
        toast.success('تم إنشاء إذن التسليم');
      }
      loadData(); if (editing) { setShowModal(false); setEditing(null); } else saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const [postingNote, setPostingNote] = useState(null);   // the note being posted, as it was on the list
  const openInvoiceModal = (note) => {
    const id = note.id;
    setPostingNote(note);
    const today = todayStr();
    setShowInvoiceModal(id);
    setInvoiceNo('');
    // propose the next invoice number (it can be changed); never overwrite something already typed
    api.get('/delivery-notes/next-invoice-no').then(r => setInvoiceNo(typed => typed || r.data.invoice_no)).catch(() => {});
    setInvoiceWarehouseId(note?.warehouse_id ? String(note.warehouse_id) : '');
    setDeliverCustomerId(note?.customer_id || null);
    setDeliverPrices(
      (note?.items || []).map(i => ({
        item_id: i.item_id, item_name: i.Item?.name || i.item_name || '',
        price: i.Item?.sale_price || '', tax_rate: '',
        weight: Number(i.net_weight || i.gross_weight || 0), roll_count: Number(i.roll_count || 0),
      }))
    );
    setUseCash(false); setCashAmount(''); setCashDate(note?.date || today);
    setUseCheck(false); setCheckAmount(''); setCheckDate(note?.date || today);
    setCheckNo(''); setCheckDueDate(''); setCheckBank('');
  };

  const updateDeliverPrice = (idx, field, value) => {
    setDeliverPrices(prices => prices.map((p, i) => i === idx ? { ...p, [field]: value } : p));
  };

  // Live preview of the invoice total from the prices being entered, so the
  // expected-balance figure below updates as the user types.
  const deliverInvoiceTotal = deliverPrices.reduce((s, p) => {
    const price = Number(p.price || 0), tax = Number(p.tax_rate || 0), weight = Number(p.weight || 0);
    return s + weight * price * (1 + tax / 100);
  }, 0);
  const deliverCustomerBalance = customers.find(c => c.id === deliverCustomerId)?.balance;
  const deliverExpectedBalance = deliverCustomerBalance != null
    ? Number(deliverCustomerBalance) + deliverInvoiceTotal - (useCash ? Number(cashAmount || 0) : 0) - (useCheck ? Number(checkAmount || 0) : 0)
    : null;

  const handleDeliver = async () => {
    if (!invoiceNo.trim()) return toast.error('أدخل رقم الفاتورة');
    if (!invoiceWarehouseId) return toast.error('اختر المخزن');
    if (useCash && !Number(cashAmount)) return toast.error('أدخل قيمة الدفعة النقدية');
    if (useCheck && (!checkNo.trim() || !Number(checkAmount) || !checkDueDate)) return toast.error('أكمل بيانات الشيك');
    // a warning only: posting more than the warehouse holds leaves a negative balance
    const lines = (postingNote?.items || []).map(i => {
      const item = allItems.find(m => m.id === i.item_id);
      return { item_id: i.item_id, name: i.Item?.name || item?.name, weight: Number(i.net_weight || i.gross_weight || 0), quantity: i.roll_count, stockable: item?.is_stockable ?? i.Item?.is_stockable };
    });
    const balances = await api.get('/delivery-notes/stock-balances').then(r => r.data).catch(() => null);
    if (!confirmWarnings([...negativeWarnings(lines), ...shortageWarnings(lines, balances, Number(invoiceWarehouseId))])) return;
    try {
      const payments = [];
      if (useCash) payments.push({ method: 'cash', amount: Number(cashAmount), date: cashDate });
      if (useCheck) payments.push({ method: 'check', amount: Number(checkAmount), date: checkDate, check_no: checkNo.trim(), due_date: checkDueDate, bank_name: checkBank });
      const payload = {
        invoice_no: invoiceNo.trim(), warehouse_id: Number(invoiceWarehouseId),
        items: deliverPrices.map(p => ({ item_id: p.item_id, price: Number(p.price || 0), tax_rate: Number(p.tax_rate || 0) })),
        payments,
      };
      await api.post(`/delivery-notes/${showInvoiceModal}/deliver`, payload);
      toast.success(`تم ترحيل إذن التسليم — فاتورة رقم ${invoiceNo.trim()}`);
      setShowInvoiceModal(null); loadData();
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف إذن التسليم؟')) return;
    try { await api.delete(`/delivery-notes/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  // printed header/footer text comes from the company settings (defaults = the original wording)
  const [companyInfo, setCompanyInfo] = useState({});
  useEffect(() => { api.get('/options/company').catch(() => api.get('/settings')).then(r => setCompanyInfo(r.data)).catch(() => {}); }, []);
  const co = (key, fallback) => (companyInfo[key] ?? fallback);

  const handlePrint = (note, showCompany = true) => {
    const coName = co('company_name', '') || 'شركة بلاست سنتر';
    const coAddress = co('company_address', '');
    const coActivity = co('company_activity', 'إنتاج وطباعة مواد التعبئة والتغليف');
    const idLines = [['س . ت', co('company_commercial_reg', '293219')], ['بطاقة ضريبية', co('company_tax_card', '5974')], ['ضريبة القيمة المضافة', co('company_vat_no', '018/461/100')]]
      .filter(([, v]) => v).map(([l, v]) => html`<div>${l} : ${v}</div>`);
    const cust = getCustomerName(note.customer_id);
    const printContent = html`
      <html dir="rtl"><head><title>إذن استلام بضاعة (${note.note_no})</title>
      <style>
        body{font-family:Cairo,sans-serif;padding:30px 40px;direction:rtl;font-size:14px}
        .header{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:10px}
        .header-right{text-align:right}
        .header-left{text-align:left;font-size:13px}
        .company-name{font-size:20px;font-weight:bold;margin-bottom:3px}
        .company-desc{font-size:12px;color:#555;margin-bottom:2px}
        h1{text-align:center;font-size:20px;margin:15px 0 5px}
        .doc-info{display:flex;justify-content:space-between;margin:10px 0}
        .doc-info span{font-size:14px}
        .customer{font-size:16px;margin:10px 0}
        table{width:100%;border-collapse:collapse;margin:15px 0}
        th,td{border:1px solid #333;padding:8px 10px;text-align:right;vertical-align:top}
        th{background:#e8e8e8;font-weight:bold;font-size:13px}
        .qty-col{width:120px;text-align:center;font-size:16px;font-weight:bold}
        .detail-line{margin:2px 0;font-size:11px;color:#666}
        .detail-label{color:#555}
        .weight-words{font-weight:bold;margin-bottom:5px}
        .product-name{font-weight:bold;font-size:14px;margin:2px 0}
        .footer{margin-top:30px;display:flex;justify-content:space-between;font-size:13px}
        .footer div{min-width:200px}
        .address{text-align:center;margin-top:50px;font-size:12px;color:#666;border-top:1px solid #ccc;padding-top:10px}
      </style></head><body>
      ${showCompany ? html`<div class="header">
        <div class="header-right">
          <div class="company-name">${coName}</div>
          ${coActivity ? html`<div class="company-desc">${coActivity}</div>` : ''}
        </div>
        <div class="header-left">
          ${idLines}
        </div>
      </div>` : ''}
      <h1>اذن استلام بضاعة</h1>
      <div class="doc-info">
        <span><strong>(${note.note_no})</strong></span>
        <span>التاريخ: ${note.date.split('-').reverse().join('/')}</span>
      </div>
      <div class="customer">اسم العميل : <strong>${cust}</strong></div>
      <table>
        <thead><tr><th class="qty-col">الوزن الصافي</th><th>البيان</th></tr></thead>
        <tbody>
          ${(note.items || []).map(item => {
            const name = item.Item?.name || item.item_name || '';
            const code = item.Item?.code || item.item_code || '';
            const nw = Number(item.net_weight) || 0;
            const rc = Number(item.roll_count) || 0;
            const cw = Number(item.core_weight) || 0;
            const ww = Number(item.wood_weight) || 0;
            const sw = Number(item.stretch_weight) || 0;
            const gw = Number(item.gross_weight) || 0;
            const details = [html`<div class="weight-words">${numberToArabicWords(nw)}</div>`];
            if (item.product_description) details.push(html`<div class="product-name">${item.product_description}</div>`);
            details.push(html`<div class="detail-line">${name} ${code}</div>`);
            if (item.batch_no) details.push(html`<div class="detail-line"><span class="detail-label">رقم الباتش :</span> ${item.batch_no}</div>`);
            if (rc) details.push(html`<div class="detail-line"><span class="detail-label">عدد</span> ${rc} بكرة</div>`);
            if (cw) details.push(html`<div class="detail-line"><span class="detail-label">وزن الكور للبكرة</span> ${cw} كجم</div>`);
            if (ww) details.push(html`<div class="detail-line"><span class="detail-label">وزن الخشب</span> ${ww} كجم</div>`);
            if (sw) details.push(html`<div class="detail-line"><span class="detail-label">وزن الاسترتش</span> ${sw} كجم</div>`);
            if (gw) details.push(html`<div class="detail-line" style="font-size:13px;color:#000">الوزن القائم  ${gw} كجم</div>`);
            return html`<tr><td class="qty-col">${nw} ك</td><td>${details}</td></tr>`;
          })}
        </tbody>
      </table>
      <div class="footer">
        <div>اسم السائق / ${note.driver_name || '_______________'}</div>
        <div>اسم المستلم / ${note.receiver_name || '_______________'}</div>
      </div>
      <div class="footer" style="margin-top:15px">
        <div>رقم السيارة / ${note.car_no || '_______________'}</div>
        <div>التوقيع / _______________</div>
      </div>
      ${showCompany && coAddress ? html`<div class="address">${coAddress}</div>` : ''}
      </body></html>`;
    printPage(printContent);
  };

  return (
    <div className="space-y-5">
      <div className="page-header">
        <h1 className="page-title">إذون التسليم</h1>
        {can('delivery_notes', 'create') && <button onClick={openFresh}
          className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> إذن تسليم جديد</button>}
      </div>

      <div className="page-card">
        <div className="flex gap-3 flex-wrap mb-4">
          <div className="relative flex-1 min-w-[200px]">
            <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
            <input className="erp-input pr-10" placeholder="بحث بالرقم أو اسم العميل..." value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <label className="flex items-center gap-1 text-sm text-gray-500">من <DateInput className="erp-input w-auto" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></label>
          <label className="flex items-center gap-1 text-sm text-gray-500">إلى <DateInput className="erp-input w-auto" value={dateTo} onChange={e => setDateTo(e.target.value)} /></label>
          {anyFilter && <button type="button" onClick={clearFilters} className="erp-btn erp-btn-outline">مسح الفلاتر</button>}
        </div>

        <div className="overflow-x-auto rounded-lg border border-gray-100">
          <table className="erp-table">
            <thead><tr>
              <SortTh column="note_no" sort={sort}>رقم الإذن</SortTh>
              <SortTh column="date" sort={sort}>التاريخ</SortTh>
              <SortTh column="customer" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[130px]`} value={customerFilter} onChange={e => setCustomerFilter(e.target.value)}><option value="">العميل</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></SortTh>
              <SortTh><SearchableSelect className={`${HEADER_SELECT} min-w-[130px]`} value={itemFilter} onChange={e => setItemFilter(e.target.value)}><option value="">الأصناف</option>{allItems.map(m => <option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}</SearchableSelect></SortTh>
              <SortTh column="weight" sort={sort}>إجمالي الوزن</SortTh>
              <SortTh column="status" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[100px]`} value={filterStatus} onChange={e => setFilterStatus(e.target.value)}><option value="">الحالة</option><option value="pending">معلق</option><option value="delivered">تم التسليم</option></SearchableSelect></SortTh>
              <th>إجراءات</th>
            </tr></thead>
            <tbody>
              {list.loaded && list.total === 0 && <tr><td colSpan={7} className="text-center py-8 text-gray-400">لا توجد إذون تسليم</td></tr>}
              {list.rows.map(n => (
                <tr key={n.id}>
                  <td className="font-bold">({n.note_no})</td>
                  <td className="whitespace-nowrap">{fmtDate(n.date)}</td>
                  <td className="font-medium">{n.Customer?.name || getCustomerName(n.customer_id)}</td>
                  <td>
                    {(n.items || []).map((item, i) => (
                      <div key={i} className="text-sm">{item.Item?.name || item.item_name || '-'} — {Number(item.net_weight)} كجم ({item.roll_count} بكرة)</div>
                    ))}
                  </td>
                  <td className="font-bold">{(n.items || []).reduce((s, i) => s + Number(i.net_weight), 0).toLocaleString()} كجم</td>
                  <td>{n.status === 'pending' ? <span className="badge badge-yellow">معلق</span> : <span className="badge badge-green">تم التسليم</span>}</td>
                  <td>
                    <div className="flex gap-1">
                      {n.status === 'pending' && can('delivery_notes', 'edit') && (
                        <button onClick={() => openInvoiceModal(n)} className="erp-btn erp-btn-success py-1 px-2 text-xs flex items-center gap-1"><MdReceipt size={14} /> ترحيل</button>
                      )}
                      {n.status === 'pending' && can('delivery_notes', 'edit') && (
                        <button onClick={() => openEdit(n)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>
                      )}
                      <button onClick={() => handlePrint(n, false)} className="erp-btn erp-btn-outline py-1 px-2 text-xs flex items-center gap-1"><MdPrint size={14} /> طباعة</button>
                      <button onClick={() => handlePrint(n, true)} className="erp-btn erp-btn-outline py-1 px-2 text-xs flex items-center gap-1 text-gray-400"><MdPrint size={14} /> هيدر</button>
                      {n.status === 'pending' && can('delivery_notes', 'delete') && (
                        <button onClick={() => handleDelete(n.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager paged={list} noun="إذن" />
        </div>
      </div>

      {showModal && (
        <Modal title="إذن تسليم جديد" onClose={() => setShowModal(false)} width="max-w-4xl">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="form-label flex items-center justify-between gap-2">العميل * <QuickAddParty kind="customer" onCreated={p => { setCustomers(prev => [p, ...prev]); setForm(f => ({ ...f, customer_id: String(p.id) })); }} /></label>
                <SearchableSelect className="erp-input" required value={form.customer_id} onChange={e => setForm({ ...form, customer_id: e.target.value })}>
                  <option value="">— اختر —</option>
                  {customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </SearchableSelect>
              </div>
              <div>
                <label className="form-label">التاريخ *</label>
                <DateInput className="erp-input" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} />
              </div>
              <div>
                <label className="form-label">اسم السائق</label>
                <input className="erp-input" value={form.driver_name} onChange={e => setForm({ ...form, driver_name: e.target.value })} />
              </div>
              <div>
                <label className="form-label">رقم السيارة</label>
                <input className="erp-input" value={form.car_no} onChange={e => setForm({ ...form, car_no: e.target.value })} />
              </div>
            </div>

            {!editing && previousNotes.length > 0 && (
              <div className="bg-blue-50 border border-blue-100 rounded-lg p-3 flex flex-wrap items-center gap-3">
                <label className="form-label mb-0 text-blue-800">نسخ من إذن سابق لهذا العميل</label>
                <div className="min-w-[320px]">
                  <SearchableSelect className="erp-input" value="" onChange={e => copyFromNote(e.target.value)}>
                    <option value="">— اختر إذناً —</option>
                    {previousNotes.map(n => <option key={n.id} value={n.id}>({n.note_no}) {fmtDate(n.date)} — {noteKg(n).toLocaleString()} كجم — {(n.items || []).map(i => i.Item?.name).filter(Boolean).join('، ')}</option>)}
                  </SearchableSelect>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="form-label mb-0">الأصناف</label>
                <button type="button" onClick={addItem} className="erp-btn erp-btn-outline py-1 px-2 text-xs">+ صنف</button>
              </div>

              {form.items.map((item, idx) => (
                <div key={idx} className="border border-gray-200 rounded-lg p-3 mb-3 bg-gray-50">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-gray-500">صنف #{idx + 1}</span>
                    </div>
                    {form.items.length > 1 && <button type="button" onClick={() => removeItem(idx)} className="text-red-500 text-xs cursor-pointer">حذف</button>}
                  </div>
                  <div className="grid grid-cols-3 gap-3 mb-2">
                    <div>
                      <label className="form-label flex items-center justify-between gap-2">الصنف * <QuickAddItem items={allItems} onCreated={it => { setAllItems(prev => [it, ...prev]); updateItem(idx, 'item_id', String(it.id)); }} /></label>
                      <SearchableSelect className="erp-input" value={item.item_id} onChange={e => updateItem(idx, 'item_id', e.target.value)}>
                        <option value="">— اختر —</option>
                        {allItems.map(m => <option key={m.id} value={m.id}>{m.name} ({m.code})</option>)}
                      </SearchableSelect>
                    </div>
                    <div>
                      <label className="form-label">الوزن الصافي (كجم) *</label>
                      <input type="number" step="0.1" className="erp-input" required value={item.net_weight} onChange={e => updateItem(idx, 'net_weight', e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">رقم الباتش</label>
                      <input className="erp-input" value={item.batch_no} onChange={e => updateItem(idx, 'batch_no', e.target.value)} />
                    </div>
                  </div>
                  <div className="mb-2">
                    <label className="form-label">تعريف المنتج</label>
                    <input className="erp-input" value={item.product_description} onChange={e => updateItem(idx, 'product_description', e.target.value)} />
                  </div>
                  <div className="grid grid-cols-5 gap-3">
                    <div>
                      <label className="form-label">عدد البكر</label>
                      <input type="number" className="erp-input" value={item.roll_count} onChange={e => updateItem(idx, 'roll_count', e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">وزن الكور للبكرة</label>
                      <input type="number" step="0.1" className="erp-input" value={item.core_weight} onChange={e => updateItem(idx, 'core_weight', e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">وزن الخشب</label>
                      <input type="number" step="0.1" className="erp-input" value={item.wood_weight} onChange={e => updateItem(idx, 'wood_weight', e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">وزن الاسترتش</label>
                      <input type="number" step="0.1" className="erp-input" value={item.stretch_weight} onChange={e => updateItem(idx, 'stretch_weight', e.target.value)} />
                    </div>
                    <div>
                      <label className="form-label">الوزن القائم</label>
                      <input type="number" step="0.1" className="erp-input" value={item.gross_weight} onChange={e => updateItem(idx, 'gross_weight_manual', e.target.value)} />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ إذن التسليم</button>
            </div>
          </form>
        </Modal>
      )}

      {showInvoiceModal && (
        <Modal title="ترحيل لفاتورة بيع" onClose={() => setShowInvoiceModal(null)} width="max-w-lg" zIndex={100}>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="form-label">رقم الفاتورة *</label>
                <input className="erp-input text-left" dir="ltr" required autoFocus value={invoiceNo} onFocus={e => e.target.select()} onChange={e => setInvoiceNo(e.target.value)} placeholder="مثال: 1001" />
                <p className="text-xs text-gray-400 mt-1">مقترح: الرقم التالي، وتقدر تغيّره</p>
              </div>
              <div>
                <label className="form-label">المخزن *</label>
                <SearchableSelect className="erp-input" required value={invoiceWarehouseId} onChange={e => setInvoiceWarehouseId(e.target.value)}>
                  <option value="">— اختر —</option>
                  {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                </SearchableSelect>
              </div>
            </div>
            <div>
              <label className="form-label mb-2">أسعار الأصناف</label>
              <table className="erp-table">
                <thead><tr><th>الصنف</th><th>العدد</th><th>الوزن (كجم)</th><th>السعر *</th><th>ضريبة %</th></tr></thead>
                <tbody>
                  {deliverPrices.map((p, idx) => (
                    <tr key={idx}>
                      <td className="text-sm">{p.item_name}</td>
                      <td className="text-sm">{Number(p.roll_count || 0).toLocaleString()}</td>
                      <td className="text-sm">{Number(p.weight || 0).toLocaleString()}</td>
                      <td><input type="number" step="0.01" className="erp-input py-1" required value={p.price} onChange={e => updateDeliverPrice(idx, 'price', e.target.value)} /></td>
                      <td><input type="number" step="0.01" className="erp-input py-1 w-20" value={p.tax_rate} onChange={e => updateDeliverPrice(idx, 'tax_rate', e.target.value)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-3">
              <label className="form-label mb-0">دفعة عند الترحيل (اختياري — يمكن الاثنان معًا)</label>

              <div className="border rounded-lg p-3">
                <label className="flex items-center gap-2 font-medium text-sm">
                  <input type="checkbox" checked={useCash} onChange={e => setUseCash(e.target.checked)} /> دفعة نقدية
                </label>
                {useCash && (
                  <div className="grid grid-cols-2 gap-3 mt-2">
                    <div><label className="form-label">القيمة *</label><input type="number" step="0.01" className="erp-input" value={cashAmount} onChange={e => setCashAmount(e.target.value)} /></div>
                    <div><label className="form-label">التاريخ</label><DateInput className="erp-input" value={cashDate} onChange={e => setCashDate(e.target.value)} /></div>
                  </div>
                )}
              </div>

              <div className="border rounded-lg p-3">
                <label className="flex items-center gap-2 font-medium text-sm">
                  <input type="checkbox" checked={useCheck} onChange={e => setUseCheck(e.target.checked)} /> شيك
                </label>
                {useCheck && (
                  <div className="grid grid-cols-2 gap-3 mt-2">
                    <div><label className="form-label">رقم الشيك *</label><input className="erp-input" value={checkNo} onChange={e => setCheckNo(e.target.value)} /></div>
                    <div><label className="form-label">القيمة *</label><input type="number" step="0.01" className="erp-input" value={checkAmount} onChange={e => setCheckAmount(e.target.value)} /></div>
                    <div><label className="form-label">تاريخ الاستحقاق *</label><DateInput className="erp-input" value={checkDueDate} onChange={e => setCheckDueDate(e.target.value)} /></div>
                    <div><label className="form-label">البنك</label><input className="erp-input" value={checkBank} onChange={e => setCheckBank(e.target.value)} /></div>
                  </div>
                )}
              </div>

              {deliverExpectedBalance != null && (
                <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm space-y-1">
                  <div className="flex justify-between"><span>الرصيد الحالي:</span><strong>{Number(deliverCustomerBalance).toLocaleString()} ج.م</strong></div>
                  <div className="flex justify-between"><span>+ إجمالي الفاتورة:</span><strong>{deliverInvoiceTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })} ج.م</strong></div>
                  {useCash && Number(cashAmount) > 0 && <div className="flex justify-between text-green-700"><span>- الدفعة النقدية:</span><strong>{Number(cashAmount).toLocaleString()} ج.م</strong></div>}
                  {useCheck && Number(checkAmount) > 0 && <div className="flex justify-between text-green-700"><span>- الشيك:</span><strong>{Number(checkAmount).toLocaleString()} ج.م</strong></div>}
                  <div className="flex justify-between border-t pt-1 font-bold text-primary"><span>الرصيد المتوقع بعد الترحيل (نظري):</span><span>{deliverExpectedBalance.toLocaleString(undefined, { maximumFractionDigits: 2 })} ج.م</span></div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button onClick={() => setShowInvoiceModal(null)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button onClick={handleDeliver} className="erp-btn erp-btn-primary">ترحيل</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
