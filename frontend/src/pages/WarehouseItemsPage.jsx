import { useState, useEffect, useRef } from 'react';
import useAutoRefresh from '../hooks/useAutoRefresh';
import { useNavigate } from 'react-router-dom';
import { MdSearch, MdPrint, MdBarChart, MdViewColumn } from 'react-icons/md';
import api from '../api/axios';
import SearchableSelect from '../components/SearchableSelect';
import SortButton from '../components/SortButton';
import usePaged from '../hooks/usePaged';
import Pager from '../components/Pager';

const COLUMNS = [
  { key: 'code', label: 'الكود' },
  { key: 'name', label: 'الصنف' },
  { key: 'category', label: 'القسم' },
  { key: 'type', label: 'النوع' },
  { key: 'width', label: 'العرض (سم)' },
  { key: 'warehouse', label: 'المخزن' },
  { key: 'qty', label: 'العدد' },
  { key: 'weight', label: 'الوزن (كجم)' },
  { key: 'unit', label: 'الوحدة' },
  { key: 'purchase_price', label: 'سعر الشراء' },
  { key: 'sale_price', label: 'سعر البيع' },
  { key: 'value', label: 'القيمة الإجمالية' },
];
// Columns that can be sorted from the header arrow. qty/weight/value differ per
// warehouse row, so those sort the rows inside an item and the items by their total.
const SORTABLE = ['code', 'name', 'category', 'type', 'width', 'qty', 'weight', 'unit', 'purchase_price', 'sale_price', 'value'];
const ROW_LEVEL = ['qty', 'weight', 'value'];
const VISIBLE_COLS_KEY = 'warehouseItems.visibleCols';

function loadVisibleCols() {
  try {
    const saved = JSON.parse(localStorage.getItem(VISIBLE_COLS_KEY));
    if (saved && typeof saved === 'object') return { ...Object.fromEntries(COLUMNS.map(c => [c.key, true])), ...saved };
  } catch { /* ignore */ }
  return Object.fromEntries(COLUMNS.map(c => [c.key, true]));
}

export default function WarehouseItemsPage() {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [qtyFilter, setQtyFilter] = useState('');
  const [weightFilter, setWeightFilter] = useState('');
  const [widthFilter, setWidthFilter] = useState('');
  const [sortKey, setSortKey] = useState('');
  const [sortDir, setSortDir] = useState('asc');
  const [search, setSearch] = useState('');
  const [visibleCols, setVisibleCols] = useState(loadVisibleCols);
  const [showColMenu, setShowColMenu] = useState(false);
  const colMenuRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(VISIBLE_COLS_KEY, JSON.stringify(visibleCols)); } catch { /* ignore */ }
  }, [visibleCols]);

  useEffect(() => {
    if (!showColMenu) return;
    const onClick = (e) => { if (colMenuRef.current && !colMenuRef.current.contains(e.target)) setShowColMenu(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [showColMenu]);

  const toggleCol = (key) => setVisibleCols(v => ({ ...v, [key]: !v[key] }));
  // The المخزن column now hosts the warehouse-filter dropdown in its header,
  // so it must stay visible (subject to the columns menu) even once a
  // specific warehouse is selected, unlike before when selecting one hid it.
  const isVisible = (key) => visibleCols[key];
  const visibleCount = COLUMNS.filter(c => isVisible(c.key)).length + 1; // +1 for the actions column

  useEffect(() => {
    api.get('/stock/items-stock').then(r => setItems(r.data)).catch(() => {});
    api.get('/warehouses').then(r => setWarehouses(r.data)).catch(() => {});
  }, []);
  // stock changes whenever any branch sells or receives: keep the figures current
  useAutoRefresh(() => api.get('/stock/items-stock').then(r => setItems(r.data)).catch(() => {}));

  const widths = [...new Set(items.filter(i => i.width != null).map(i => Number(i.width)))].sort((a, b) => a - b);
  const categories = [...new Set(items.map(i => i.category_name).filter(Boolean))].sort();
  // Only offer the types that actually exist within the selected category
  // (all types when no category is selected).
  const types = [...new Set(
    items
      .filter(i => !categoryFilter || i.category_name === categoryFilter)
      .map(i => i.type_name)
      .filter(Boolean)
  )].sort();
  // If the chosen type stops being available after the category changes, ignore it.
  const activeTypeFilter = types.includes(typeFilter) ? typeFilter : '';

  const filtered = items.filter(item => {
    if (search) {
      const q = search.toLowerCase();
      if (!item.item_name?.toLowerCase().includes(q) && !item.item_code?.toLowerCase().includes(q)) return false;
    }
    if (categoryFilter && item.category_name !== categoryFilter) return false;
    if (activeTypeFilter && item.type_name !== activeTypeFilter) return false;
    if (itemFilter && String(item.item_id) !== itemFilter) return false;
    if (widthFilter && String(Number(item.width)) !== widthFilter) return false;
    return true;
  });

  // For display: if a specific warehouse is selected, show one row per item with that
  // warehouse's qty. Otherwise, items stocked in more than one warehouse are split into
  // one row per warehouse (stacked under the same item) so each balance is visible on
  // its own; items in a single warehouse (or none) stay as a single row.
  let displayRows;
  if (warehouseFilter) {
    const selectedWarehouseName = warehouses.find(w => w.id === Number(warehouseFilter))?.name || null;
    displayRows = filtered.map(item => {
      const wh = item.warehouses.find(w => w.warehouse_id === Number(warehouseFilter));
      return { ...item, qty: wh ? wh.quantity : 0, weight: wh ? wh.weight : 0, warehouseName: selectedWarehouseName, isFirst: true, rowSpan: 1, key: String(item.item_id) };
    });
  } else {
    displayRows = [];
    filtered.forEach(item => {
      if (item.warehouses.length > 1) {
        item.warehouses.forEach((w, idx) => {
          displayRows.push({
            ...item, qty: w.quantity, weight: w.weight, warehouseName: w.warehouse_name,
            isFirst: idx === 0, rowSpan: idx === 0 ? item.warehouses.length : 0,
            key: `${item.item_id}-${w.warehouse_id}`,
          });
        });
      } else {
        displayRows.push({
          ...item, qty: item.total_quantity, weight: item.total_weight,
          warehouseName: item.warehouses[0]?.warehouse_name || '—',
          isFirst: true, rowSpan: 1, key: String(item.item_id),
        });
      }
    });
  }
  // العدد / الوزن header filters work on the balance of each displayed row (so a
  // per-warehouse row is judged on its own balance). Filtering rows out can drop
  // the first row of an item group, so the code/name cells' rowSpan is rebuilt.
  const stateOk = (v, state) => !state || (state === 'positive' ? Number(v) > 0 : state === 'zero' ? Number(v) === 0 : Number(v) < 0);
  if (qtyFilter || weightFilter) {
    const kept = displayRows.filter(r => stateOk(r.qty, qtyFilter) && stateOk(r.weight, weightFilter));
    const counts = {};
    kept.forEach(r => { counts[r.item_id] = (counts[r.item_id] || 0) + 1; });
    const seen = new Set();
    displayRows = kept.map(r => {
      const first = !seen.has(r.item_id);
      seen.add(r.item_id);
      return { ...r, isFirst: first, rowSpan: first ? counts[r.item_id] : 0 };
    });
  }
  const itemCount = new Set(displayRows.map(r => r.item_id)).size;

  const getValue = (item) => Number(item.weight || 0) * Number(item.purchase_price || 0);

  // Header sort: one click = smallest to largest, second = largest to smallest, third = off.
  const toggleSort = (key) => {
    if (sortKey !== key) { setSortKey(key); setSortDir('asc'); }
    else if (sortDir === 'asc') setSortDir('desc');
    else { setSortKey(''); setSortDir('asc'); }
  };
  const sortVal = (r, key) => {
    switch (key) {
      case 'code': return r.item_code;
      case 'name': return r.item_name;
      case 'category': return r.category_name;
      case 'type': return r.type_name;
      case 'width': return r.width != null ? Number(r.width) : null;
      case 'qty': return Number(r.qty);
      case 'weight': return Number(r.weight);
      case 'unit': return r.unit;
      case 'purchase_price': return Number(r.purchase_price || 0);
      case 'sale_price': return Number(r.sale_price || 0);
      case 'value': return getValue(r);
      default: return null;
    }
  };
  if (sortKey) {
    const dir = sortDir === 'asc' ? 1 : -1;
    // Empty values always go last, whichever direction is chosen.
    const cmp = (a, b) => {
      if (a == null || a === '' || b == null || b === '') return (a == null || a === '' ? 1 : 0) - (b == null || b === '' ? 1 : 0);
      const c = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'ar', { numeric: true });
      return c * dir;
    };
    const groups = [];
    const byId = new Map();
    displayRows.forEach(r => {
      let g = byId.get(r.item_id);
      if (!g) { g = { rows: [] }; byId.set(r.item_id, g); groups.push(g); }
      g.rows.push(r);
    });
    groups.forEach(g => {
      if (ROW_LEVEL.includes(sortKey)) {
        g.rows.sort((a, b) => cmp(sortVal(a, sortKey), sortVal(b, sortKey)));
        g.val = g.rows.reduce((sum, r) => sum + sortVal(r, sortKey), 0);
      } else g.val = sortVal(g.rows[0], sortKey);
    });
    groups.sort((a, b) => cmp(a.val, b.val));
    displayRows = groups.flatMap(g => g.rows.map((r, i) => ({ ...r, isFirst: i === 0, rowSpan: i === 0 ? g.rows.length : 0 })));
  }

  // pages of whole items (one item can be several rows, one per warehouse)
  const itemGroups = [];
  displayRows.forEach(r => { if (r.isFirst || !itemGroups.length) itemGroups.push([r]); else itemGroups[itemGroups.length - 1].push(r); });
  const paged = usePaged(itemGroups, [search, warehouseFilter, categoryFilter, typeFilter, itemFilter, qtyFilter, weightFilter, widthFilter, sortKey, sortDir]);

  const printCols = COLUMNS.filter(c => isVisible(c.key) && c.key !== 'sale_price');
  const printCellFor = (item, key) => {
    switch (key) {
      case 'code': return item.isFirst ? (item.item_code || '') : '';
      case 'name': return item.isFirst ? (item.item_name || '') : '';
      case 'category': return item.isFirst ? (item.category_name || '') : '';
      case 'type': return item.isFirst ? (item.type_name || '') : '';
      case 'width': return item.isFirst && item.width != null ? Number(item.width).toLocaleString() : '';
      case 'warehouse': return item.warehouseName || '';
      case 'qty': return Number(item.qty).toLocaleString();
      case 'weight': return Number(item.weight).toLocaleString();
      case 'unit': return item.unit || '';
      case 'purchase_price': return Number(item.purchase_price || 0).toLocaleString();
      case 'value': return getValue(item).toLocaleString();
      default: return '';
    }
  };

  const handlePrint = () => {
    const whName = warehouses.find(w => w.id === Number(warehouseFilter))?.name || 'كل المخازن';
    const totalValue = displayRows.reduce((s, r) => s + getValue(r), 0);
    const valueColIdx = printCols.findIndex(c => c.key === 'value');
    const rows = displayRows.map(item => `<tr>${printCols.map(c => `<td>${printCellFor(item, c.key)}</td>`).join('')}</tr>`).join('');
    const win = window.open('', '_blank');
    win.document.write(`<html dir="rtl"><head><title>مخزن الأصناف</title>
      <style>body{font-family:Cairo,sans-serif;padding:40px;direction:rtl}h1{font-size:20px;text-align:center;margin-bottom:10px}
      table{width:100%;border-collapse:collapse;margin:15px 0}th,td{border:1px solid #333;padding:6px 8px;text-align:right;font-size:13px}th{background:#f0f0f0}
      .info{text-align:center;color:#555;margin-bottom:15px;font-size:13px}
      tfoot td{font-weight:bold;background:#f0f0f0}</style></head>
      <body><h1>مخزن الأصناف</h1><div class="info">المخزن: ${whName}</div>
      <table><thead><tr>${printCols.map(c => `<th>${c.key === 'purchase_price' ? 'سعر التكلفة' : c.label}</th>`).join('')}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr>${printCols.map((c, i) => i === valueColIdx ? `<td>${totalValue.toLocaleString()} ج.م</td>` : i === 0 ? `<td colspan="${valueColIdx >= 0 ? valueColIdx : printCols.length}">الإجمالي</td>` : (i < valueColIdx ? '' : `<td></td>`)).join('')}</tr></tfoot>
      </table></body></html>`);
    win.document.close(); win.print();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h1 className="text-xl font-bold text-gray-800">مخزن الأصناف</h1>
        <div className="flex gap-2 relative" ref={colMenuRef}>
          <button onClick={() => setShowColMenu(v => !v)} className="erp-btn erp-btn-outline flex items-center gap-1">
            <MdViewColumn size={18} /> الأعمدة
          </button>
          {showColMenu && (
            <div className="absolute top-full mt-1 left-0 bg-white border border-gray-200 rounded-lg shadow-lg p-3 z-20 min-w-[180px] space-y-1">
              {COLUMNS.map(c => (
                <label key={c.key} className="flex items-center gap-2 text-sm py-1 cursor-pointer hover:bg-gray-50 rounded px-1">
                  <input type="checkbox" checked={visibleCols[c.key]} onChange={() => toggleCol(c.key)} />
                  {c.label}
                </label>
              ))}
            </div>
          )}
          <button onClick={handlePrint} className="erp-btn erp-btn-outline flex items-center gap-1">
            <MdPrint size={18} /> طباعة
          </button>
        </div>
      </div>

      <div className="flex gap-3 flex-wrap items-center">
        <div className="relative flex-1 min-w-[200px]">
          <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
          <input className="erp-input pr-10" placeholder="بحث باسم الصنف أو الكود..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead>
            <tr>
              {COLUMNS.filter(c => isVisible(c.key)).map(c => (
                <th key={c.key}>
                  <div className="flex items-center gap-1">
                  {c.key === 'category' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[110px]" value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)}>
                      <option value="">القسم</option>
                      {categories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                    </SearchableSelect>
                  ) : c.key === 'type' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[100px]" value={activeTypeFilter} onChange={e => setTypeFilter(e.target.value)}>
                      <option value="">النوع</option>
                      {types.map(t => <option key={t} value={t}>{t}</option>)}
                    </SearchableSelect>
                  ) : c.key === 'width' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[100px]" value={widthFilter} onChange={e => setWidthFilter(e.target.value)}>
                      <option value="">العرض (سم)</option>
                      {widths.map(w => <option key={w} value={String(w)}>{w.toLocaleString()}</option>)}
                    </SearchableSelect>
                  ) : c.key === 'name' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[170px]" value={itemFilter} onChange={e => setItemFilter(e.target.value)}>
                      <option value="">الصنف</option>
                      {items.map(i => <option key={i.item_id} value={i.item_id}>{i.item_code} - {i.item_name}</option>)}
                    </SearchableSelect>
                  ) : c.key === 'qty' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[110px]" value={qtyFilter} onChange={e => setQtyFilter(e.target.value)}>
                      <option value="">العدد</option>
                      <option value="positive">متاح (أكبر من صفر)</option>
                      <option value="zero">صفر</option>
                      <option value="negative">سالب</option>
                    </SearchableSelect>
                  ) : c.key === 'weight' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[110px]" value={weightFilter} onChange={e => setWeightFilter(e.target.value)}>
                      <option value="">الوزن (كجم)</option>
                      <option value="positive">متاح (أكبر من صفر)</option>
                      <option value="zero">صفر</option>
                      <option value="negative">سالب</option>
                    </SearchableSelect>
                  ) : c.key === 'warehouse' ? (
                    <SearchableSelect className="erp-input py-1 text-sm font-semibold text-gray-700 placeholder:text-gray-700 placeholder:font-semibold min-w-[110px]" value={warehouseFilter} onChange={e => setWarehouseFilter(e.target.value)}>
                      <option value="">المخزن</option>
                      {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
                    </SearchableSelect>
                  ) : c.label}
                  {SORTABLE.includes(c.key) && <SortButton column={c.key} sortKey={sortKey} sortDir={sortDir} onSort={toggleSort} />}
                  </div>
                </th>
              ))}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {displayRows.length === 0 && (
              <tr><td colSpan={visibleCount} className="text-center py-10 text-gray-400">لا توجد بيانات</td></tr>
            )}
            {paged.rows.flat().map((item) => (
              <tr key={item.key} className={item.qty < 0 ? 'bg-red-50' : ''}>
                {isVisible('code') && item.isFirst && <td className="font-mono text-sm text-gray-500" rowSpan={item.rowSpan}>{item.item_code}</td>}
                {isVisible('name') && item.isFirst && <td className="font-medium" rowSpan={item.rowSpan}>{item.item_name}</td>}
                {isVisible('category') && item.isFirst && <td className="text-sm text-gray-500" rowSpan={item.rowSpan}>{item.category_name || '—'}</td>}
                {isVisible('type') && item.isFirst && <td className="text-sm text-gray-500" rowSpan={item.rowSpan}>{item.type_name || '—'}</td>}
                {isVisible('width') && item.isFirst && <td className="text-sm text-gray-500" rowSpan={item.rowSpan}>{item.width != null ? Number(item.width).toLocaleString() : '—'}</td>}
                {isVisible('warehouse') && (
                  <td className="text-xs text-gray-400">{item.warehouseName || '—'}</td>
                )}
                {isVisible('qty') && (
                  <td className={`font-bold ${item.qty < 0 ? 'text-red-600' : item.qty === 0 ? 'text-gray-400' : ''}`}>
                    {Number(item.qty).toLocaleString()}
                  </td>
                )}
                {isVisible('weight') && (
                  <td className={item.weight < 0 ? 'text-red-600' : ''}>
                    {Number(item.weight).toLocaleString()}
                  </td>
                )}
                {isVisible('unit') && <td className="text-gray-500">{item.unit}</td>}
                {isVisible('purchase_price') && <td className="text-gray-600">{Number(item.purchase_price || 0).toLocaleString()} ج.م</td>}
                {isVisible('sale_price') && <td className="text-gray-600">{Number(item.sale_price || 0) > 0 ? Number(item.sale_price).toLocaleString() + ' ج.م' : '—'}</td>}
                {isVisible('value') && <td className="font-bold text-primary">{getValue(item) > 0 ? getValue(item).toLocaleString() + ' ج.م' : '—'}</td>}
                {item.isFirst && (
                  <td rowSpan={item.rowSpan}>
                    <button
                      type="button"
                      title="حركة الصنف"
                      onClick={() => navigate(`/reports/item-movement?item_id=${item.item_id}`)}
                      className="erp-btn erp-btn-outline py-1 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
                    >
                      <MdBarChart size={14} /> حركة الصنف
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          {displayRows.length > 0 && (() => {
            const leadCols = ['code', 'name', 'category', 'type', 'width', 'warehouse'].filter(isVisible);
            const numericLeadCols = ['qty', 'weight'].filter(isVisible);
            const trailingCols = ['unit', 'purchase_price', 'sale_price'].filter(isVisible);
            return (
              <tfoot>
                <tr className="bg-gray-50 font-bold">
                  {leadCols.length > 0 && <td colSpan={leadCols.length}>الإجمالي ({itemCount} صنف)</td>}
                  {numericLeadCols.includes('qty') && <td>{displayRows.reduce((s, r) => s + Number(r.qty), 0).toLocaleString()}</td>}
                  {numericLeadCols.includes('weight') && <td>{displayRows.reduce((s, r) => s + Number(r.weight), 0).toLocaleString()}</td>}
                  {trailingCols.map(k => <td key={k}></td>)}
                  {isVisible('value') && <td className="text-primary">{displayRows.reduce((s, r) => s + getValue(r), 0).toLocaleString()} ج.م</td>}
                  <td></td>
                </tr>
              </tfoot>
            );
          })()}
        </table>
        <Pager paged={paged} noun="صنف" />
      </div>
    </div>
  );
}
