import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { MdAdd } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import Modal from './Modal';
import NameHint, { confirmDuplicate } from './NameHint';

// «+ صنف جديد» next to an item list inside a document: a small window with the code (filled in), name, unit and
// purchase price. `items` is the list the document already holds (for the next code and the same-name warning),
// `onCreated(item)` gets the saved item so the document can add it to its list and select it.
export default function QuickAddItem({ items, onCreated }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ code: '', name: '', unit: 'كيلو', purchase_price: '' });
  const [saving, setSaving] = useState(false);
  if (!can('items', 'create')) return null;

  const show = () => {
    const maxId = (items || []).reduce((m, it) => Math.max(m, it.id || 0), 0);
    setForm({ code: `ITM-${String(maxId + 1).padStart(4, '0')}`, name: '', unit: 'كيلو', purchase_price: '' });
    setOpen(true);
  };

  const save = async () => {
    if (saving) return;
    if (!form.code.trim()) return toast.error('أدخل كود الصنف');
    if (!form.name.trim()) return toast.error('أدخل اسم الصنف');
    if (!confirmDuplicate(form.name, items, 'صنف')) return;
    setSaving(true);
    try {
      const { data } = await api.post('/items', { ...form, name: form.name.trim(), purchase_price: Number(form.purchase_price || 0), reorder_level: 0, category_id: null });
      toast.success(`تمت إضافة الصنف «${data.name}»`);
      setOpen(false);
      onCreated(data);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ في إضافة الصنف'); }
    finally { setSaving(false); }
  };

  return (
    <>
      <button type="button" title="إضافة صنف جديد" onClick={show}
        className="border border-primary text-primary hover:bg-primary/10 rounded py-1 px-1.5 shrink-0 flex items-center gap-0.5 cursor-pointer text-[10px] leading-none whitespace-nowrap">
        <MdAdd size={12} /> صنف جديد
      </button>
      {open && createPortal(
        <Modal title="صنف جديد" onClose={() => setOpen(false)} width="max-w-md" zIndex={70}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div><label className="form-label">الكود *</label><input className="erp-input" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} /></div>
              <div><label className="form-label">الوحدة</label>
                <select className="erp-input" value={form.unit} onChange={e => setForm({ ...form, unit: e.target.value })}><option value="كيلو">كيلو</option><option value="قطعة">قطعة</option><option value="-">-</option></select></div>
            </div>
            <div>
              <label className="form-label">اسم الصنف *</label>
              <input className="erp-input" autoFocus value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <NameHint name={form.name} lists={[{ label: 'صنف', records: items }]} />
            </div>
            <div><label className="form-label">سعر الشراء</label><input type="number" step="0.01" className="erp-input" value={form.purchase_price} onChange={e => setForm({ ...form, purchase_price: e.target.value })} /></div>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={save} disabled={saving} className="erp-btn erp-btn-primary disabled:opacity-50">{saving ? 'جاري الحفظ...' : 'حفظ واختيار'}</button>
              <button type="button" onClick={() => setOpen(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
            </div>
          </div>
        </Modal>,
        document.body
      )}
    </>
  );
}
