import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'react-toastify';
import { MdAdd } from 'react-icons/md';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import Modal from './Modal';
import NameHint, { usePartyLists, confirmDuplicate } from './NameHint';

// «+ عميل جديد» / «+ مورد جديد» next to a customer / supplier list inside a document (invoice, receipt, return ...):
// a small window with just the name, phone and address, so the user does not have to leave the document and lose
// what has been typed. `onCreated(record)` gets the saved record (the document selects it).
const KINDS = {
  customer: { module: 'customers', url: '/customers', label: 'عميل', other: 'supplier' },
  supplier: { module: 'suppliers', url: '/suppliers', label: 'مورد', other: 'customer' },
};

export default function QuickAddParty({ kind, onCreated }) {
  const k = KINDS[kind];
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', address: '' });
  const [saving, setSaving] = useState(false);
  const lists = usePartyLists(open);
  if (!can(k.module, 'create')) return null;

  const save = async () => {
    if (saving) return;
    if (!form.name.trim()) return toast.error(`أدخل اسم ال${k.label}`);
    if (!confirmDuplicate(form.name, lists[`${kind}s`], k.label)) return;
    setSaving(true);
    try {
      const { data } = await api.post(k.url, { name: form.name.trim(), phone: form.phone, address: form.address });
      toast.success(`تم إضافة ال${k.label} «${data.name}»`);
      setOpen(false);
      setForm({ name: '', phone: '', address: '' });
      onCreated(data);
    } catch (err) { toast.error(err.response?.data?.error || 'خطأ'); }
    finally { setSaving(false); }
  };

  return (
    <>
      <button type="button" title={`إضافة ${k.label} جديد`} onClick={() => setOpen(true)}
        className="border border-primary text-primary hover:bg-primary/10 rounded py-0.5 px-1.5 shrink-0 inline-flex items-center gap-0.5 cursor-pointer text-[11px] leading-none whitespace-nowrap">
        <MdAdd size={13} /> {k.label} جديد
      </button>
      {open && createPortal(
        <Modal title={`${k.label} جديد`} onClose={() => setOpen(false)} width="max-w-md" zIndex={70}>
          <div className="space-y-3">
            <div>
              <label className="form-label">الاسم *</label>
              <input className="erp-input" autoFocus value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
              <NameHint name={form.name} lists={[
                { label: k.label, records: lists[`${kind}s`] },
                { label: KINDS[k.other].label, records: lists[`${k.other}s`], other: true },
              ]} />
            </div>
            <div><label className="form-label">الهاتف</label><input className="erp-input" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
            <div><label className="form-label">العنوان</label><input className="erp-input" value={form.address} onChange={e => setForm({ ...form, address: e.target.value })} /></div>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={save} disabled={saving} className="erp-btn erp-btn-primary disabled:opacity-50">{saving ? 'جاري الحفظ...' : 'حفظ'}</button>
              <button type="button" onClick={() => setOpen(false)} className="erp-btn erp-btn-secondary">إلغاء</button>
            </div>
          </div>
        </Modal>,
        document.body
      )}
    </>
  );
}
