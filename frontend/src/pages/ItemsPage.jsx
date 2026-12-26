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
import NameHint, { confirmDuplicate } from '../components/NameHint';

const emptyForm = { code: '', name: '', category_id: '', type_id: '', unit: 'كيلو', purchase_price: '', reorder_level: '', width: '', is_stockable: true };

export default function ItemsPage() {
  const { can } = useAuth();
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [types, setTypes] = useState([]);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [itemFilter, setItemFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [unitFilter, setUnitFilter] = useState('');
  const { sortKey, sortDir, toggleSort, resetSort } = useSort();
  const sort = { sortKey, sortDir, onSort: toggleSort };
  const anyFilter = !!(search || filterCat || itemFilter || typeFilter || unitFilter || sortKey);
  const clearFilters = () => { setSearch(''); setFilterCat(''); setItemFilter(''); setTypeFilter(''); setUnitFilter(''); resetSort(); };
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);

  const loadData = async (opts) => {
    try {
      const [itemsRes, catsRes, typesRes] = await Promise.all([api.get('/items'), api.get('/categories'), api.get('/item-types')]);
      setItems(itemsRes.data);
      setCategories(catsRes.data);
      setTypes(typesRes.data);
    } catch { if (!opts?.silent) toast.error('خطأ في تحميل البيانات'); }
  };

  useEffect(() => { loadData(); }, []);
  useAutoRefresh(loadData);

  const matched = items.filter(i => {
    const matchSearch = !search || i.name.includes(search) || i.code.includes(search);
    const matchCat = !filterCat || String(i.category_id) === filterCat;
    const matchItem = !itemFilter || String(i.id) === itemFilter;
    const matchType = !typeFilter || String(i.type_id) === typeFilter;
    const matchUnit = !unitFilter || i.unit === unitFilter;
    return matchSearch && matchCat && matchItem && matchType && matchUnit;
  });
  const units = [...new Set(items.map(i => i.unit).filter(Boolean))].sort();

  // justSaved: the id of an item saved a moment ago, not yet in the list on screen
  const generateCode = (justSaved) => {
    const maxId = items.reduce((max, it) => Math.max(max, it.id || 0), Number.isInteger(justSaved) ? justSaved : 0);
    return `ITM-${String(maxId + 1).padStart(4, '0')}`;
  };

  const openAdd = (justSaved) => { setEditing(null); setForm({ ...emptyForm, code: generateCode(justSaved) }); setShowModal(true); };
  const openEdit = (item) => {
    setEditing(item);
    setForm({ code: item.code, name: item.name, category_id: item.category_id || '', type_id: item.type_id || '', unit: item.unit, purchase_price: item.purchase_price, reorder_level: item.reorder_level, width: item.width || '', is_stockable: item.is_stockable });
    setShowModal(true);
  };

  const handleSave = async (e) => {
    if (!editing && !confirmDuplicate(form.name, items, 'صنف')) { e.preventDefault(); return; }
    e.preventDefault();
    try {
      const payload = { ...form, purchase_price: Number(form.purchase_price || 0), reorder_level: Number(form.reorder_level || 0), width: form.width !== '' ? Number(form.width) : null, category_id: form.category_id ? Number(form.category_id) : null, type_id: form.type_id ? Number(form.type_id) : null };
      let savedId;
      if (editing) {
        await api.put(`/items/${editing.id}`, payload);
        toast.success('تم تحديث الصنف');
      } else {
        savedId = (await api.post('/items', payload)).data?.id;
        toast.success('تمت إضافة الصنف');
      }
      loadData();
      if (editing) setShowModal(false); else saveAndNew(() => setShowModal(false), () => openAdd(savedId));
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const handleDelete = async (id) => {
    if (!window.confirm('هل أنت متأكد من حذف هذا الصنف؟')) return;
    try {
      await api.delete(`/items/${id}`);
      toast.success('تم حذف الصنف');
      loadData();
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
  };

  const getCatName = (catId) => categories.find(c => c.id === catId)?.name || '-';
  const sortVal = (i, key) => {
    switch (key) {
      case 'code': return i.code;
      case 'name': return i.name;
      case 'category': return i.category_id ? getCatName(i.category_id) : null;
      case 'unit': return i.unit;
      case 'purchase_price': return Number(i.purchase_price);
      case 'reorder_level': return Number(i.reorder_level);
      case 'type': return i.ItemType?.name || null;
      default: return null;
    }
  };
  const filtered = sortRows(matched, sortKey, sortDir, sortVal);
  const paged = usePaged(filtered, [search, filterCat, itemFilter, typeFilter, unitFilter, sortKey, sortDir]);

  return (
    <div className="space-y-5">
      <div className="page-header">
        <h1 className="page-title">تعريف أصناف</h1>
        {can('items', 'create') && (
          <button onClick={openAdd} className="erp-btn erp-btn-primary flex items-center gap-1">
            <MdAdd size={20} /> إضافة صنف
          </button>
        )}
      </div>

      <div className="page-card">
        <div className="flex gap-3 flex-wrap mb-4">
          <div className="relative flex-1 min-w-[200px]">
            <MdSearch className="absolute right-3 top-2.5 text-gray-400" size={20} />
            <input className="erp-input pr-10" placeholder="بحث بالاسم أو الكود..." value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          {anyFilter && <button type="button" onClick={clearFilters} className="erp-btn erp-btn-outline">مسح الفلاتر</button>}
        </div>

        <div className="overflow-x-auto rounded-lg border border-gray-100">
        <table className="erp-table">
          <thead>
            <tr>
              <SortTh column="code" sort={sort}>الكود</SortTh>
              <SortTh column="name" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[170px]`} value={itemFilter} onChange={e => setItemFilter(e.target.value)}><option value="">اسم الصنف</option>{items.map(i => <option key={i.id} value={i.id}>{i.code} - {i.name}</option>)}</SearchableSelect></SortTh>
              <SortTh column="category" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[110px]`} value={filterCat} onChange={e => setFilterCat(e.target.value)}><option value="">القسم</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</SearchableSelect></SortTh>
              <SortTh column="unit" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[90px]`} value={unitFilter} onChange={e => setUnitFilter(e.target.value)}><option value="">الوحدة</option>{units.map(u => <option key={u} value={u}>{u}</option>)}</SearchableSelect></SortTh>
              <SortTh column="purchase_price" sort={sort}>سعر الشراء</SortTh>
              <SortTh column="reorder_level" sort={sort}>حد الطلب</SortTh>
              <SortTh column="type" sort={sort}><SearchableSelect className={`${HEADER_SELECT} min-w-[100px]`} value={typeFilter} onChange={e => setTypeFilter(e.target.value)}><option value="">النوع</option>{types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</SearchableSelect></SortTh>
              <th>إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 && <tr><td colSpan={8} className="text-center py-8 text-gray-400">لا توجد أصناف</td></tr>}
            {paged.rows.map(item => (
              <tr key={item.id}>
                <td className="font-mono text-xs text-gray-500">{item.code}</td>
                <td className="font-medium">
                  {item.name}
                  {!item.is_stockable && <span className="mr-1 badge badge-gray text-xs">لا مخزني</span>}
                </td>
                <td><span className="badge badge-blue">{getCatName(item.category_id)}</span></td>
                <td>{item.unit}</td>
                <td className="whitespace-nowrap">{money(item.purchase_price)} ج.م</td>
                <td>{Number(item.reorder_level).toLocaleString()}</td>
                <td>{item.ItemType?.name ? <span className="badge badge-blue">{item.ItemType.name}</span> : <span className="text-gray-400 text-xs">—</span>}</td>
                <td>
                  <div className="flex gap-1">
                    {can('items', 'edit') && <button onClick={() => openEdit(item)} className="erp-btn erp-btn-outline py-1 px-2 text-xs"><MdEdit size={14} /></button>}
                    {can('items', 'delete') && <button onClick={() => handleDelete(item.id)} className="erp-btn erp-btn-danger py-1 px-2 text-xs"><MdDelete size={14} /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pager paged={paged} noun="صنف" />
        </div>
        <p className="text-sm text-gray-400 mt-3">إجمالي: {filtered.length} صنف</p>
      </div>

      {showModal && (
        <Modal title={editing ? 'تعديل صنف' : 'إضافة صنف'} onClose={() => setShowModal(false)} width="max-w-lg">
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="form-label">الكود *</label>
                <input className="erp-input" required value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} />
              </div>
              <div>
                <label className="form-label">القسم</label>
                <div className="flex gap-1">
                  <SearchableSelect className="erp-input flex-1" value={form.category_id} onChange={e => setForm({ ...form, category_id: e.target.value })}>
                    <option value="">— بدون قسم —</option>
                    {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </SearchableSelect>
                  <button type="button" title="إضافة قسم جديد" onClick={async () => {
                    const name = window.prompt('اسم القسم الجديد:');
                    if (!name?.trim()) return;
                    try {
                      const r = await api.post('/categories', { name: name.trim() });
                      await loadData();
                      setForm(f => ({ ...f, category_id: String(r.data.id) }));
                    } catch (err) { toast.error(err.response?.data?.error || 'خطأ في إضافة القسم'); }
                  }} className="erp-btn erp-btn-outline px-2 text-lg font-bold">+</button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="form-label">النوع</label>
                <div className="flex gap-1">
                  <SearchableSelect className="erp-input flex-1" value={form.type_id} onChange={e => setForm({ ...form, type_id: e.target.value })}>
                    <option value="">— بدون نوع —</option>
                    {types.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </SearchableSelect>
                  <button type="button" title="إضافة نوع جديد" onClick={async () => {
                    const name = window.prompt('اسم النوع الجديد:');
                    if (!name?.trim()) return;
                    try {
                      const r = await api.post('/item-types', { name: name.trim() });
                      await loadData();
                      setForm(f => ({ ...f, type_id: String(r.data.id) }));
                    } catch (err) { toast.error(err.response?.data?.error || 'خطأ في إضافة النوع'); }
                  }} className="erp-btn erp-btn-outline px-2 text-lg font-bold">+</button>
                </div>
              </div>
            </div>
            <div>
              <label className="form-label">اسم الصنف *</label>
              <input className="erp-input" required value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />{!editing && <NameHint name={form.name} lists={[{ label: 'صنف', records: items }]} />}
            </div>
            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="form-label">الوحدة</label>
                <select className="erp-input" value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })}>
                  <option value="كيلو">كيلو</option>
                  <option value="قطعة">قطعة</option>
                  <option value="-">-</option>
                </select>
              </div>
              <div>
                <label className="form-label">العرض (سم)</label>
                <input type="number" step="0.01" className="erp-input" placeholder="اختياري" value={form.width} onChange={e => setForm({ ...form, width: e.target.value })} />
              </div>
              <div>
                <label className="form-label">سعر الشراء</label>
                <input type="number" step="0.01" className="erp-input" value={form.purchase_price} onChange={e => setForm({ ...form, purchase_price: e.target.value })} />
              </div>
              <div>
                <label className="form-label">حد الطلب</label>
                <input type="number" className="erp-input" value={form.reorder_level} onChange={e => setForm({ ...form, reorder_level: e.target.value })} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input type="checkbox" id="is_stockable" checked={form.is_stockable} onChange={e => setForm({ ...form, is_stockable: e.target.checked })} />
              <label htmlFor="is_stockable" className="text-sm text-gray-700">صنف مخزني (يؤثر على المخزون)</label>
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
