import { useState, useEffect } from 'react';
import { toast } from 'react-toastify';
import { MdSave, MdWarning } from 'react-icons/md';
import api from '../api/axios';
import SearchableSelect from '../components/SearchableSelect';
import { useAuth } from '../hooks/useAuth';
import { todayStr } from '../utils/today';

export default function OpeningInventoryPage() {
  const { can } = useAuth();
  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [rows, setRows] = useState([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([api.get('/items'), api.get('/warehouses')]).then(([it, wh]) => {
      setItems(it.data.filter(i => i.is_stockable));
      setWarehouses(wh.data);
      if (wh.data.length) setWarehouseId(String(wh.data[0].id));
    }).catch(() => {});
  }, []);

  // When warehouse changes, load current stock into rows
  useEffect(() => {
    if (!warehouseId || items.length === 0) return;
    api.get('/stock/items-stock').then(r => {
      const stockMap = {};
      r.data.forEach(s => {
        const wh = s.warehouses.find(w => w.warehouse_id === Number(warehouseId));
        stockMap[s.item_id] = { qty: wh ? wh.quantity : 0, weight: wh ? wh.weight : 0 };
      });
      setRows(items.map(item => ({
        item_id: item.id,
        code: item.code,
        name: item.name,
        unit: item.unit,
        quantity: stockMap[item.id]?.qty ?? 0,
        weight: stockMap[item.id]?.weight ?? 0,
        cost_price: item.purchase_price || 0,
        // what the screen saw: only rows changed from this are saved, and only if the balance is still this
        was: { quantity: Number(stockMap[item.id]?.qty ?? 0), weight: Number(stockMap[item.id]?.weight ?? 0), cost: Number(item.purchase_price || 0) },
      })));
    }).catch(() => {});
  }, [warehouseId, items.length]);

  const updateRow = (idx, field, val) => {
    setRows(r => r.map((row, i) => i === idx ? { ...row, [field]: val } : row));
  };

  const isChanged = (r) => Number(r.quantity || 0) !== r.was.quantity || Number(r.weight || 0) !== r.was.weight || Number(r.cost_price || 0) !== r.was.cost;

  const handleSave = async () => {
    if (!warehouseId) return toast.error('اختر المخزن');
    const changed = rows.filter(isChanged);
    if (changed.length === 0) return toast.info('لم تغيّر أي صنف، لا يوجد ما يُحفظ');
    setSaving(true);
    const today = todayStr();
    const after = {};   // item_id -> what its row must show from now on
    const moved = [];
    let saved = 0, failed = 0, reason = '';
    for (const row of changed) {
      try {
        await api.post('/stock/adjustments', {
          item_id: row.item_id,
          warehouse_id: Number(warehouseId),
          quantity: Number(row.quantity),
          weight: Number(row.weight || 0),
          unit_price: Number(row.cost_price || 0),
          movement_type: 'تعديل جرد',
          date: today,
          description: 'جرد أول المدة',
          // refused if the balance is no longer what this screen loaded (a sale or purchase came in meanwhile)
          expected_quantity: row.was.quantity,
          expected_weight: row.was.weight,
        });
        saved++;
        after[row.item_id] = { was: { quantity: Number(row.quantity || 0), weight: Number(row.weight || 0), cost: Number(row.cost_price || 0) } };
      } catch (err) {
        const data = err.response?.data;
        if (data?.code === 'STOCK_CHANGED') {
          moved.push(row.name);
          after[row.item_id] = { quantity: data.quantity, weight: data.weight, was: { ...row.was, quantity: data.quantity, weight: data.weight } };
        } else {
          failed++;
          reason = data?.error || reason;
        }
      }
    }
    setRows(list => list.map(row => (after[row.item_id] ? { ...row, ...after[row.item_id] } : row)));
    setSaving(false);
    if (moved.length) toast.warning(`رصيد الأصناف دي اتغيّر من وقت ما فتحت الشاشة، فما اتحفظتش: ${moved.join('، ')}. ظهر رصيدها الجديد، راجعها وأدخلها تاني`, { autoClose: false });
    if (failed) toast.error(`تم حفظ ${saved} صنف، وفشل ${failed}${reason ? ': ' + reason : ''}`);
    else if (saved) toast.success(`تم حفظ جرد ${saved} صنف بنجاح`);
  };

  // value is priced by weight (kg); the count is only the fallback for an item with no weight
  const lineValue = (r) => (Number(r.weight || 0) || Number(r.quantity || 0)) * Number(r.cost_price || 0);
  const hasBalance = (r) => Number(r.weight) > 0 || Number(r.quantity) > 0;
  const totalValue = rows.reduce((s, r) => s + lineValue(r), 0);
  const nonZeroCount = rows.filter(hasBalance).length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-800">جرد أول المدة</h1>
          <p className="text-sm text-gray-500 mt-0.5">إدخال الأرصدة الافتتاحية للمخزون عند بدء النظام</p>
        </div>
        {can('stock', 'create') && (
          <button onClick={handleSave} disabled={saving || rows.length === 0} className="erp-btn erp-btn-primary flex items-center gap-2 disabled:opacity-50">
            <MdSave size={20} />{saving ? 'جاري الحفظ...' : 'حفظ الجرد'}
          </button>
        )}
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-start gap-3">
        <MdWarning size={22} className="text-amber-500 shrink-0 mt-0.5" />
        <div className="text-sm text-amber-800">
          <strong>تنبيه:</strong> هذه الصفحة تستخدم <strong>تعديل جرد</strong> — كل حفظ يضبط العدد الحالية على القيمة المُدخلة. استخدمها مرة واحدة عند بدء النظام أو عند إجراء جرد فعلي. بيتحفظ بس الأصناف اللي غيّرتها.
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-4 flex flex-wrap gap-4 items-end">
        <div>
          <label className="form-label">المخزن</label>
          <SearchableSelect className="erp-input" value={warehouseId} onChange={e => { setRows([]); setWarehouseId(e.target.value); }}>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </SearchableSelect>
        </div>
        {rows.length > 0 && (
          <div className="flex gap-4 mr-auto text-sm text-gray-600">
            <span>أصناف بها رصيد: <strong className="text-primary">{nonZeroCount}</strong></span>
            <span>إجمالي قيمة المخزون: <strong className="text-primary">{totalValue.toLocaleString()} ج.م</strong></span>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead>
            <tr>
              <th>الكود</th>
              <th>الصنف</th>
              <th>الوحدة</th>
              <th>العدد</th>
              <th>الوزن (كجم)</th>
              <th>سعر التكلفة</th>
              <th>القيمة</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={7} className="text-center py-10 text-gray-400">اختر مخزن لتحميل الأصناف</td></tr>
            )}
            {rows.map((row, idx) => {
              const val = lineValue(row);
              return (
                <tr key={row.item_id} className={hasBalance(row) ? 'bg-green-50/30' : ''}>
                  <td className="font-mono text-xs text-gray-400">{row.code}</td>
                  <td className="font-medium text-sm">{row.name}</td>
                  <td className="text-gray-500 text-sm">{row.unit}</td>
                  <td>
                    <input
                      type="number" min="0" step="0.001"
                      className="erp-input py-1 w-28 text-sm"
                      value={row.quantity}
                      onChange={e => updateRow(idx, 'quantity', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number" min="0" step="0.001"
                      className="erp-input py-1 w-28 text-sm"
                      value={row.weight}
                      onChange={e => updateRow(idx, 'weight', e.target.value)}
                    />
                  </td>
                  <td>
                    <input
                      type="number" min="0" step="0.01"
                      className="erp-input py-1 w-28 text-sm"
                      value={row.cost_price}
                      onChange={e => updateRow(idx, 'cost_price', e.target.value)}
                    />
                  </td>
                  <td className={`font-bold text-sm ${val > 0 ? 'text-primary' : 'text-gray-300'}`}>
                    {val > 0 ? val.toLocaleString() + ' ج.م' : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="bg-gray-50 font-bold">
                <td colSpan={6} className="text-left">الإجمالي</td>
                <td className="text-primary">{totalValue.toLocaleString()} ج.م</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
