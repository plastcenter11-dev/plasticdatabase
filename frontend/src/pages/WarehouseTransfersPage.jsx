import { useState, useEffect } from 'react';
import { saveAndNew } from '../utils/saveAndNew';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { toast } from 'react-toastify';
import Modal from '../components/Modal';
import SearchableSelect from '../components/SearchableSelect';
import { MdAdd, MdDelete, MdCheckCircle } from 'react-icons/md';
import api from '../api/axios';
import { shortageWarnings, negativeWarnings, confirmWarnings } from '../utils/stockWarnings';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';

export default function WarehouseTransfersPage() {
  const { can } = useAuth();
  const [transfers, setTransfers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [items, setItems] = useState([]);
  const [stockData, setStockData] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({ from_warehouse_id: '', to_warehouse_id: '', date: todayStr(), items: [{ item_id: '', quantity: '', weight: '' }] });

  const loadData = async (opts) => {
    try {
      const [t, w, it, st] = await Promise.all([api.get('/stock/transfers'), api.get('/warehouses'), api.get('/items'), api.get('/stock/items-stock')]);
      setTransfers(t.data); setWarehouses(w.data); setItems(it.data.filter(i => i.is_stockable)); setStockData(st.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };
  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);
  const paged = usePaged(transfers, '');

  // Available quantity/weight for an item in the currently-selected source
  // warehouse, so the person filling the transfer knows what they can move.
  const availableStock = (itemId) => {
    if (!itemId || !form.from_warehouse_id) return null;
    const entry = stockData.find(s => s.item_id === Number(itemId));
    const wh = entry?.warehouses.find(w => w.warehouse_id === Number(form.from_warehouse_id));
    return { quantity: wh?.quantity || 0, weight: wh?.weight || 0 };
  };

  const updateFormItem = (idx, field, value) => {
    const fitems = [...form.items];
    fitems[idx] = { ...fitems[idx], [field]: value };
    setForm({ ...form, items: fitems });
  };
  const addFormItem = () => setForm({ ...form, items: [...form.items, { item_id: '', quantity: '', weight: '' }] });
  const removeFormItem = (idx) => setForm({ ...form, items: form.items.filter((_, i) => i !== idx) });

  // warnings only (negative entry, more than the source warehouse holds): the person may still go on
  const warnBeforeMoving = async (rows, fromWarehouseId) => {
    const lines = (rows || []).map(i => {
      const item = items.find(x => x.id === Number(i.item_id));
      return { item_id: Number(i.item_id), name: item?.name || i.Item?.name, weight: i.weight, quantity: i.quantity, stockable: item?.is_stockable };
    });
    const balances = await api.get('/stock/balances').then(r => r.data).catch(() => null);
    return confirmWarnings([...negativeWarnings(lines), ...shortageWarnings(lines, balances, fromWarehouseId)]);
  };

  // an empty screen for a new record (the "new" button, and again after each new record is saved)
  const openFresh = () => { setForm({ from_warehouse_id: '', to_warehouse_id: '', date: todayStr(), items: [{ item_id: '', quantity: '', weight: '' }] }); setShowModal(true); };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!form.from_warehouse_id || !form.to_warehouse_id) return toast.error('اختر المخازن');
    if (form.from_warehouse_id === form.to_warehouse_id) return toast.error('لا يمكن التحويل لنفس المخزن');
    if (!(await warnBeforeMoving(form.items, Number(form.from_warehouse_id)))) return;
    try {
      await api.post('/stock/transfers', { ...form, from_warehouse_id: Number(form.from_warehouse_id), to_warehouse_id: Number(form.to_warehouse_id), items: form.items.map(i => ({ item_id: Number(i.item_id), quantity: Number(i.quantity), weight: Number(i.weight || 0) })) });
      toast.success('تم إنشاء أمر التحويل');
      loadData(); saveAndNew(() => setShowModal(false), openFresh);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('حذف التحويل ده؟ لسه ماتأكدش، فمفيش أرصدة هتتغير.')) return;
    try { await api.delete(`/stock/transfers/${id}`); toast.success('تم الحذف'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleConfirm = async (id) => {
    const transfer = transfers.find(x => x.id === id);   // the stock may have changed since it was entered
    if (!(await warnBeforeMoving(transfer?.items, transfer?.from_warehouse_id))) return;
    try { await api.post(`/stock/transfers/${id}/confirm`); toast.success('تم تأكيد التحويل'); loadData(); }
    catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">تحويلات مخازن</h1>
        {can('stock', 'create') && <button onClick={openFresh} className="erp-btn erp-btn-primary flex items-center gap-1"><MdAdd size={20} /> تحويل جديد</button>}
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>التاريخ</th><th>من مخزن</th><th>إلى مخزن</th><th>الأصناف</th><th>الحالة</th><th>إجراءات</th></tr></thead>
          <tbody>
            {transfers.length === 0 && <tr><td colSpan={6} className="text-center py-8 text-gray-400">لا توجد تحويلات</td></tr>}
            {paged.rows.map(t => (
              <tr key={t.id}>
                <td className="whitespace-nowrap">{fmtDate(t.date)}</td>
                <td className="font-medium">{t.fromWarehouse?.name || '-'}</td>
                <td className="font-medium">{t.toWarehouse?.name || '-'}</td>
                <td>{(t.items || []).map((item, i) => <div key={i} className="text-sm">{item.Item?.name || '-'} — وزن: {Number(item.weight).toLocaleString()} كجم | عدد: {Number(item.quantity).toLocaleString()}</div>)}</td>
                <td>{t.status === 'pending' ? <span className="badge badge-yellow">قيد التنفيذ</span> : <span className="badge badge-green">تم</span>}</td>
                <td>
                  <div className="flex gap-1">
                    {t.status === 'pending' && can('stock', 'edit') && <button onClick={() => handleConfirm(t.id)} className="erp-btn erp-btn-success py-1 px-2 text-xs flex items-center gap-1"><MdCheckCircle size={14} /> تأكيد</button>}
                    {t.status === 'pending' && can('stock', 'delete') && <button onClick={() => handleDelete(t.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs" title="حذف"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="تحويل" />
      </div>

      {showModal && (
        <Modal title="تحويل مخزن جديد" onClose={() => setShowModal(false)} width="max-w-2xl">
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-3 gap-3">
              <div><label className="form-label">من مخزن *</label><SearchableSelect className="erp-input" required value={form.from_warehouse_id} onChange={e => setForm({ ...form, from_warehouse_id: e.target.value })}><option value="">— اختر —</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</SearchableSelect></div>
              <div><label className="form-label">إلى مخزن *</label><SearchableSelect className="erp-input" required value={form.to_warehouse_id} onChange={e => setForm({ ...form, to_warehouse_id: e.target.value })}><option value="">— اختر —</option>{warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</SearchableSelect></div>
              <div><label className="form-label">التاريخ</label><DateInput className="erp-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            </div>
            <div>
              <div className="flex items-center justify-between mb-2"><label className="form-label mb-0">الأصناف</label><button type="button" onClick={addFormItem} className="erp-btn erp-btn-outline py-1 px-2 text-xs">+ صنف</button></div>
              <table className="erp-table">
                <thead><tr><th>الصنف</th><th>المتاح بالمخزن المصدر</th><th>الوزن (كجم)</th><th>العدد</th><th></th></tr></thead>
                <tbody>{form.items.map((item, idx) => {
                  const avail = availableStock(item.item_id);
                  return (
                  <tr key={idx}>
                    <td><SearchableSelect className="erp-input py-1" value={item.item_id} onChange={e => updateFormItem(idx, 'item_id', e.target.value)}><option value="">اختر صنف</option>{items.map(m => <option key={m.id} value={m.id}>{m.code} - {m.name}</option>)}</SearchableSelect></td>
                    <td className="text-sm text-gray-600">
                      {!form.from_warehouse_id ? <span className="text-gray-400">اختر المخزن المصدر أولاً</span>
                        : avail ? `${Number(avail.weight).toLocaleString()} كجم | عدد: ${Number(avail.quantity).toLocaleString()}`
                        : <span className="text-gray-400">—</span>}
                    </td>
                    <td><input type="number" step="0.01" className="erp-input py-1 w-24" value={item.weight} onChange={e => updateFormItem(idx, 'weight', e.target.value)} /></td>
                    <td><input type="number" className="erp-input py-1 w-24" value={item.quantity} onChange={e => updateFormItem(idx, 'quantity', e.target.value)} /></td>
                    <td>{form.items.length > 1 && <button type="button" onClick={() => removeFormItem(idx)} className="text-red-500 text-xs cursor-pointer">حذف</button>}</td>
                  </tr>
                  );
                })}</tbody>
              </table>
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
