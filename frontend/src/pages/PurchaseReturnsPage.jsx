import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { MdAdd, MdDelete, MdSearch, MdPrint, MdKeyboardArrowDown, MdKeyboardArrowLeft } from 'react-icons/md';
import api from '../api/axios';
import { shortageWarnings, negativeWarnings, confirmWarnings } from '../utils/stockWarnings';
import { useAuth } from '../hooks/useAuth';
import { effectiveUnitNet } from '../utils/returnCalc';
import { round2 } from '../utils/invoiceCalc';
import { todayStr } from '../utils/today';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';
import { html, printPage } from '../utils/printPage';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';
import QuickAddParty from '../components/QuickAddParty';

const emptyItem = { item_id: '', name: '', quantity: '', weight: '', price: '', discount: 0, total: 0 };

export default function PurchaseReturnsPage() {
  const { can } = useAuth();
  const [returns, setReturns] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [purchaseInvoices, setPurchaseInvoices] = useState([]);
  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(new Set());
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ supplier_id: '', invoice_id: '', warehouse_id: '', date: todayStr(), reason: '', items: [{ ...emptyItem }], invoice_tax_rate: 0, invoice_discount: 0, invoice_subtotal: 0 });

  const loadData = async (opts) => {
    try {
      const [r, s, it, wh] = await Promise.all([api.get('/returns/purchase'), api.get('/suppliers'), api.get('/items'), api.get('/warehouses')]);
      setReturns(r.data); setSuppliers(s.data); setItems(it.data); setWarehouses(wh.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const filtered = returns.filter(r => {
    if (!search) return true;
    return r.return_no?.includes(search) || r.Supplier?.name?.includes(search);
  });
  const paged = usePaged(filtered, search);

  const handleSupplierChange = async (supplierId) => {
    setForm({ ...form, supplier_id: supplierId, invoice_id: '', items: [{ ...emptyItem }], invoice_tax_rate: 0, invoice_discount: 0, invoice_subtotal: 0 });
    if (supplierId) {
      try {
        const { data } = await api.get(`/purchase-invoices/supplier/${supplierId}`);
        setPurchaseInvoices(data);
      } catch { setPurchaseInvoices([]); }
    } else { setPurchaseInvoices([]); }
  };

  const handleInvoiceChange = (invoiceId) => {
    const inv = purchaseInvoices.find(i => i.id === Number(invoiceId));
    if (inv) {
      const grossTotal = (inv.items || []).reduce((s, i) => s + ((Number(i.weight) || 0) > 0 ? Number(i.weight) : Number(i.quantity) || 0) * Number(i.price || 0), 0);
      const mapped = (inv.items || []).map(i => {
        const wt = Number(i.weight) || 0;
        const pr = Number(i.price) || 0;
        const disc = Number(i.discount) || 0;
        const unitNet = effectiveUnitNet(i, inv, grossTotal);
        return {
          item_id: i.item_id,
          name: i.Item?.name || '-',
          quantity: Number(i.quantity) || 0,
          weight: wt,
          price: pr,
          discount: disc,
          unitNet,
          max_qty: Number(i.quantity),
          max_weight: wt,
          total: unitNet * (wt > 0 ? wt : Number(i.quantity) || 0),
        };
      });
      const items = mapped.length > 0 ? mapped : [{ ...emptyItem }];
      setForm({ ...form, invoice_id: invoiceId, warehouse_id: inv.warehouse_id ? String(inv.warehouse_id) : form.warehouse_id, items, invoice_tax_rate: Number(inv.tax_rate) || 0, invoice_discount: Number(inv.discount) || 0, invoice_subtotal: Number(inv.subtotal) || 0 });
    } else { setForm({ ...form, invoice_id: invoiceId, items: [{ ...emptyItem }], invoice_tax_rate: 0, invoice_discount: 0, invoice_subtotal: 0 }); }
  };

  const updateItem = (idx, field, value) => {
    const items = [...form.items];
    items[idx] = { ...items[idx], [field]: value };
    // returning part of the weight returns a matching part of the rolls (whole rolls; still editable)
    if (field === 'weight' && items[idx].max_weight > 0) items[idx].quantity = Math.round((items[idx].max_qty || 0) * Math.min(Number(value) || 0, items[idx].max_weight) / items[idx].max_weight);
    const wt = Number(items[idx].weight) || 0;
    const qty = Number(items[idx].quantity) || 0;
    const pr = Number(items[idx].price) || 0;
    const disc = Number(items[idx].discount) || 0;
    if (form.invoice_id && items[idx].unitNet != null) {
      // Linked to an invoice: total scales with the effective per-unit price
      // computed once when the invoice was selected (already nets out that
      // item's share of the invoice's discount and tax).
      items[idx].total = items[idx].unitNet * (wt > 0 ? wt : qty);
    } else {
      items[idx].total = wt > 0 ? wt * pr * (1 - disc / 100) : qty * pr * (1 - disc / 100);
    }
    setForm({ ...form, items });
  };

  const calcSubtotal = () => form.items.reduce((sum, i) => sum + (i.total || 0), 0);
  // When linked to an invoice, each item's total already has its share of
  // discount/tax folded in - the tax shown here is informational only and
  // must NOT be added again on top of the subtotal.
  const calcTax = () => form.invoice_id ? 0 : round2(calcSubtotal() * (form.invoice_tax_rate / 100));
  const calcTotal = () => round2(calcSubtotal() + calcTax());

  // Without a warehouse the return only changes the supplier's account; the goods
  // leave stock only when a warehouse is chosen.
  const needsWarehouse = form.items.some(i => items.find(m => m.id === Number(i.item_id))?.is_stockable);

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm({ supplier_id: '', invoice_id: '', warehouse_id: '', date: todayStr(), reason: '', items: [{ ...emptyItem }], invoice_tax_rate: 0, invoice_discount: 0, invoice_subtotal: 0 }); setPurchaseInvoices([]); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.supplier_id) return toast.error('اختر المورد');
    if (needsWarehouse && !form.warehouse_id) return toast.error('اختر المخزن');
    const validItems = form.items.filter(i => Number(i.quantity) > 0);
    if (!validItems.length) return toast.error('أدخل كمية المرتجع');
    if (validItems.some(i => !i.item_id)) return toast.error('اختر الصنف');
    if (needsWarehouse) {   // a warning only: more than the warehouse holds
      const lines = validItems.map(i => { const item = items.find(m => m.id === Number(i.item_id)); return { item_id: Number(i.item_id), name: item?.name, weight: i.weight, quantity: i.quantity, stockable: item?.is_stockable }; });
      const balances = await api.get('/returns/purchase/stock-balances').then(r => r.data).catch(() => null);
      if (!confirmWarnings([...negativeWarnings(lines), ...shortageWarnings(lines, balances, Number(form.warehouse_id))])) return;
    }
    try {
      await api.post('/returns/purchase', {
        supplier_id: Number(form.supplier_id), invoice_id: form.invoice_id ? Number(form.invoice_id) : null,
        warehouse_id: form.warehouse_id ? Number(form.warehouse_id) : null,
        date: form.date, reason: form.reason,
        tax_rate: Number(form.invoice_tax_rate),
        tax_amount: calcTax(),
        total: calcTotal(),
        items: validItems.map(i => ({ item_id: Number(i.item_id), quantity: Number(i.quantity), weight: Number(i.weight || 0), price: Number(i.price), discount: Number(i.discount || 0), total: Number(i.total || 0) }))
      });
      toast.success('تم تسجيل مرتجع المشتريات');
      loadData(); saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف هذا المرتجع؟')) return;
    try { await api.delete(`/returns/purchase/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handlePrint = (r) => {
    const sup = r.Supplier?.name || '-';
    const retItems = r.items || [];
    const printContent = html`<html dir="rtl"><head><title>مرتجع شراء ${r.return_no}</title>
    <style>body{font-family:Cairo,sans-serif;padding:40px;direction:rtl}h1{font-size:22px;text-align:center}
    .info{display:flex;justify-content:space-between;margin:20px 0;font-size:14px}
    table{width:100%;border-collapse:collapse;margin:20px 0}th,td{border:1px solid #333;padding:8px;text-align:right}
    th{background:#f0f0f0}.totals{margin-top:15px;text-align:left;font-size:14px}.totals div{margin:4px 0}.total-line{font-size:18px;font-weight:bold}</style></head><body>
    <h1>مرتجع مشتريات</h1>
    <div class="info"><span>رقم المرتجع: <strong>${r.return_no}</strong></span><span>المورد: <strong>${sup}</strong></span><span>التاريخ: ${fmtDate(r.date)}</span></div>
    <table><thead><tr><th>#</th><th>الصنف</th><th>الوزن (كجم)</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead>
    <tbody>${retItems.map((item, i) => html`<tr><td>${i+1}</td><td>${item.Item?.name || '-'}</td><td>${Number(item.weight || 0) > 0 ? Number(item.weight).toLocaleString() : '—'}</td><td>${Number(item.quantity).toLocaleString()}</td><td>${money(item.price)}</td><td>${money(item.total)}</td></tr>`)}</tbody></table>
    <div class="totals"><div class="total-line">الإجمالي: ${money(r.total)} ج.م</div></div></body></html>`;
    printPage(printContent);
  };

  return (
    <div className="space-y-5">
      <div className="page-header">
        <h1 className="page-title">مرتجع مشتريات</h1>
        {can('purchase_invoices', 'create') && <button onClick={openFresh}
          className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> مرتجع جديد</button>}
      </div>

      <div className="page-card">
        <div className="relative max-w-md mb-4"><MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} /><input className="erp-input pr-10" placeholder="بحث..." value={search} onChange={e => setSearch(e.target.value)} /></div>
        <div className="overflow-x-auto rounded-lg border border-gray-100">
          <table className="erp-table">
            <thead><tr><th style={{width:'28px'}}></th><th>رقم المرتجع</th><th>التاريخ</th><th>المورد</th><th>الفاتورة</th><th>الإجمالي</th><th>السبب</th><th>إجراءات</th></tr></thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={8} className="text-center py-8 text-gray-400">لا توجد مرتجعات</td></tr>}
              {paged.rows.map(r => [
                <tr key={r.id} className="cursor-pointer hover:bg-gray-50" onClick={() => setExpanded(prev => { const n = new Set(prev); n.has(r.id) ? n.delete(r.id) : n.add(r.id); return n; })}>
                  <td className="text-center text-gray-400">{expanded.has(r.id) ? <MdKeyboardArrowDown size={18} /> : <MdKeyboardArrowLeft size={18} />}</td>
                  <td className="font-mono text-sm">{r.return_no}</td>
                  <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                  <td className="font-medium">{r.Supplier?.name || '-'}</td>
                  <td className="text-sm text-blue-600 font-mono">{r.PurchaseInvoice?.invoice_no || (r.invoice_id ? `#${r.invoice_id}` : '-')}</td>
                  <td className="font-bold text-red-600 whitespace-nowrap">{money(r.total)} ج.م</td>
                  <td className="text-sm text-gray-500">{r.reason || '-'}</td>
                  <td onClick={e => e.stopPropagation()} className="flex gap-1">
                    <button onClick={() => handlePrint(r)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdPrint size={14} /></button>
                    {can('purchase_invoices', 'delete') && <button onClick={() => handleDelete(r.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </td>
                </tr>,
                expanded.has(r.id) && (r.items || []).length > 0 && (
                  <tr key={`sub-${r.id}`}>
                    <td colSpan={8} className="p-0">
                      <table className="w-full text-sm">
                        <thead><tr className="bg-red-50"><td></td><th className="py-1 px-3 text-right font-semibold text-gray-600">الصنف</th><th className="py-1 px-3 text-right font-semibold text-gray-600">الوزن</th><th className="py-1 px-3 text-right font-semibold text-gray-600">العدد</th><th className="py-1 px-3 text-right font-semibold text-gray-600">السعر</th><th className="py-1 px-3 text-right font-semibold text-gray-600">الإجمالي</th></tr></thead>
                        <tbody>
                          {r.items.map((it, j) => (
                            <tr key={j} className="bg-red-50/40 border-t border-red-100">
                              <td className="w-8"></td>
                              <td className="py-1 px-3">{it.Item?.name || it.item_id}</td>
                              <td className="py-1 px-3">{Number(it.weight || 0) > 0 ? `${Number(it.weight).toLocaleString()} كجم` : '-'}</td>
                              <td className="py-1 px-3">{Number(it.quantity).toLocaleString()}</td>
                              <td className="py-1 px-3 whitespace-nowrap">{money(it.price)}</td>
                              <td className="py-1 px-3 font-medium whitespace-nowrap">{money(it.total)} ج.م</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                ),
              ])}
            </tbody>
          </table>
          <Pager paged={paged} noun="مرتجع" />
        </div>
      </div>

      {showModal && (
        <Modal title="مرتجع مشتريات جديد" onClose={() => setShowModal(false)} width="max-w-3xl">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-4 gap-3">
              <div><label className="form-label flex items-center justify-between gap-2">المورد * <QuickAddParty kind="supplier" onCreated={p => { setSuppliers(prev => [p, ...prev]); handleSupplierChange(String(p.id)); }} /></label><SearchableSelect className="erp-input" required value={form.supplier_id} onChange={e => handleSupplierChange(e.target.value)}><option value="">— اختر —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</SearchableSelect></div>
              <div><label className="form-label">فاتورة الشراء (اختياري)</label><SearchableSelect className="erp-input" value={form.invoice_id} onChange={e => handleInvoiceChange(e.target.value)}><option value="">— بدون فاتورة —</option>{purchaseInvoices.map(inv => <option key={inv.id} value={inv.id}>{inv.invoice_no} ({fmtDate(inv.date)})</option>)}</SearchableSelect></div>
              <div><label className="form-label">المخزن{needsWarehouse ? ' *' : ''}</label><SearchableSelect className="erp-input" value={form.warehouse_id} onChange={e => setForm(f => ({ ...f, warehouse_id: e.target.value }))}><option value="">— اختر —</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</SearchableSelect></div>
              <div><label className="form-label">التاريخ *</label><DateInput className="erp-input" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">سبب المرتجع</label><input className="erp-input" value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} /></div>
              <div>
                <label className="form-label">نسبة الضريبة %</label>
                {form.invoice_id
                  ? <div className="erp-input bg-gray-50 text-gray-700">{form.invoice_tax_rate}%</div>
                  : <input type="number" min="0" max="100" className="erp-input" value={form.invoice_tax_rate} onChange={e => setForm({ ...form, invoice_tax_rate: Number(e.target.value) })} />
                }
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="form-label mb-0">الأصناف المرتجعة</label>
                {!form.invoice_id && <button type="button" onClick={() => setForm(f => ({ ...f, items: [...f.items, { ...emptyItem }] }))} className="erp-btn erp-btn-outline py-1 px-2 text-xs">+ صنف</button>}
              </div>
              {!form.invoice_id ? (
                <table className="erp-table">
                  <thead><tr><th>الصنف</th><th>الوزن (كجم)</th><th>العدد</th><th>السعر</th><th>خصم %</th><th>الإجمالي</th><th></th></tr></thead>
                  <tbody>{form.items.map((item, idx) => (
                    <tr key={idx}>
                      <td>
                        <SearchableSelect className="erp-input py-1" value={item.item_id} onChange={e => updateItem(idx, 'item_id', e.target.value)}>
                          <option value="">اختر صنف</option>
                          {items.map(m => <option key={m.id} value={m.id}>{m.code} - {m.name}</option>)}
                        </SearchableSelect>
                      </td>
                      <td><input type="number" step="0.01" min="0" className="erp-input py-1 w-24" value={item.weight} onFocus={e => e.target.select()} onChange={e => updateItem(idx, 'weight', e.target.value)} /></td>
                      <td><input type="number" min="0" className="erp-input py-1 w-20" value={item.quantity} onFocus={e => e.target.select()} onChange={e => updateItem(idx, 'quantity', e.target.value)} /></td>
                      <td><input type="number" step="0.01" min="0" className="erp-input py-1 w-24" value={item.price} onChange={e => updateItem(idx, 'price', e.target.value)} /></td>
                      <td><input type="number" min="0" max="100" className="erp-input py-1 w-16" value={item.discount} onChange={e => updateItem(idx, 'discount', e.target.value)} /></td>
                      <td className="font-bold">{(item.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</td>
                      <td>{form.items.length > 1 && <button type="button" onClick={() => setForm(f => ({ ...f, items: f.items.filter((_, i) => i !== idx) }))} className="text-red-500 text-xs cursor-pointer">حذف</button>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              ) : (
              <table className="erp-table">
                <thead><tr><th>الصنف</th><th>الوزن المشترى</th><th>العدد المشترى</th><th>الوزن المرتجع</th><th>العدد المرتجع</th><th>السعر</th><th>خصم %</th><th>الإجمالي</th></tr></thead>
                <tbody>{form.items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="font-medium">{item.name || '—'}</td>
                    <td className="text-gray-500">{Number(item.max_weight || 0).toLocaleString()} كجم</td>
                    <td className="text-gray-500">{item.max_qty || '-'}</td>
                    <td><input type="number" step="0.01" min="0" className="erp-input py-1 w-24" value={item.weight} onFocus={e => e.target.select()} onChange={e => updateItem(idx, 'weight', e.target.value)} /></td>
                    <td><input type="number" min="0" className="erp-input py-1 w-20" value={item.quantity} onFocus={e => e.target.select()} onChange={e => updateItem(idx, 'quantity', e.target.value)} /></td>
                    <td className="whitespace-nowrap">{money(item.price)} ج.م</td>
                    <td>{form.invoice_id ? <span className="text-gray-700">{Number(item.discount || 0)}%</span> : <input type="number" min="0" max="100" className="erp-input py-1 w-16" value={item.discount} onChange={e => updateItem(idx, 'discount', e.target.value)} />}</td>
                    <td className="font-bold">{(item.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</td>
                  </tr>
                ))}</tbody>
              </table>
              )}
              {form.invoice_id ? (
                <div className="text-sm text-gray-500 border-t pt-3 mt-2 text-left">شامل الضريبة والخصم بنفس نسبتهما في الفاتورة الأصلية</div>
              ) : form.invoice_tax_rate > 0 && (
                <div className="flex gap-6 justify-end text-sm border-t pt-3 mt-2">
                  <span>إجمالي قبل الضريبة: <strong>{calcSubtotal().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong></span>
                  <span className="text-green-600">الضريبة ({form.invoice_tax_rate}%): <strong>+ {calcTax().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong> ج.م</span>
                </div>
              )}
              <div className="text-left mt-2 text-lg font-bold text-red-600">إجمالي المرتجع: {calcTotal().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</div>
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t">
              <button type="button" onClick={() => setShowModal(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
              <button type="submit" className="erp-btn erp-btn-primary">حفظ المرتجع</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
