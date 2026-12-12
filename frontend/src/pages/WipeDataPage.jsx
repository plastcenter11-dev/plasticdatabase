import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { MdDeleteForever, MdWarning, MdCheckCircle } from 'react-icons/md';
import api from '../api/axios';

// Clear all business data so real work can start from a clean database (admin only). The server asks for the
// admin's password again, takes a full backup first and refuses to delete anything if that backup fails.
const NAMES = {
  customers: 'العملاء', suppliers: 'الموردين', items: 'الأصناف', warehouses: 'المخازن', employees: 'الموظفين',
  categories: 'تصنيفات الأصناف', item_types: 'أنواع الأصناف', financial_years: 'السنوات المالية', opening_balances: 'الأرصدة الافتتاحية',
  stocks: 'أرصدة المخازن', stock_movements: 'حركات المخزون',
  sales_invoices: 'فواتير البيع', sales_invoice_items: 'بنود فواتير البيع', purchase_invoices: 'فواتير الشراء', purchase_invoice_items: 'بنود فواتير الشراء',
  delivery_notes: 'أذون التسليم', delivery_note_items: 'بنود أذون التسليم', delivery_note_orders: 'ربط أذون التسليم',
  sales_returns: 'مرتجعات البيع', sales_return_items: 'بنود مرتجعات البيع', purchase_returns: 'مرتجعات الشراء', purchase_return_items: 'بنود مرتجعات الشراء',
  cash_receipts: 'سندات القبض', cash_payments: 'سندات الدفع', checks: 'الشيكات', expenses: 'المصروفات', other_incomes: 'الإيرادات الأخرى',
  warehouse_transfers: 'تحويلات المخازن', warehouse_transfer_items: 'بنود تحويلات المخازن', item_assemblies: 'تركيب الأصناف', item_assembly_components: 'مكونات التركيب',
  audit_logs: 'سجل العمليات', counters: 'عدادات الأرقام',
};

export default function WipeDataPage() {
  const [info, setInfo] = useState(null);
  const [password, setPassword] = useState('');
  const [others, setOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  const load = async () => {
    try { setInfo((await api.get('/wipe')).data); }
    catch (err) { toast.error(err.response?.data?.error || 'تعذّر قراءة البيانات'); }
  };
  useEffect(() => { load(); }, []);

  const run = async (e) => {
    e.preventDefault();
    if (!password) return toast.error('اكتب كلمة المرور');
    if (!window.confirm(`هيتم مسح ${info.total_rows} سجل نهائياً (بعد نسخة احتياطية تلقائية).\nتأكد إن محدش شغال على البرنامج دلوقتي.\n\nمتأكد؟`)) return;
    setBusy(true);
    try {
      const { data } = await api.post('/wipe', { password, delete_other_users: others });
      setDone(data);
      setPassword('');
      toast.success('تم مسح البيانات');
      await load();
    } catch (err) {
      toast.error(err.response?.data?.error || 'تعذّر المسح');
    } finally { setBusy(false); }
  };

  const others_count = info ? info.users.length - 1 : 0;

  return (
    <div className="space-y-4 max-w-3xl">
      <h1 className="text-xl font-bold text-gray-800">مسح كل البيانات</h1>

      <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 flex gap-2">
        <MdWarning size={22} className="shrink-0" />
        <div>
          بيمسح كل العملاء والموردين والأصناف والمخازن والفواتير والسندات والشيكات والمخزون والسنوات المالية وسجل العمليات، وأرقام الفواتير بتبدأ من 1.
          <strong> حسابات المستخدمين وإعدادات البرنامج (بيانات المنشأة والخيارات) بتفضل.</strong> قبل المسح بياخد نسخة احتياطية كاملة تلقائياً، ولو فشلت مابيمسحش حاجة.
          الرجوع بعد كده يبقى بس من «النسخة الاحتياطية ← استعادة». استخدمه قبل بداية الشغل الحقيقي بس.
        </div>
      </div>

      {done && (
        <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-800 flex gap-2">
          <MdCheckCircle size={22} className="shrink-0" />
          <div>
            تم المسح ({done.deleted_rows} سجل). النسخة الاحتياطية اللي اتاخدت قبله: <span dir="ltr" className="font-mono">{done.backup}</span> (في مجلد database).
            ابدأ بالسنة المالية، وبعدها المخازن والأصناف والعملاء والموردين.
          </div>
        </div>
      )}

      {info && (
        <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
          <div className="p-3 text-sm text-gray-600 border-b">
            قاعدة البيانات: <span dir="ltr" className="font-mono">{info.database}</span> — اللي هيتمسح: <strong>{info.total_rows}</strong> سجل
          </div>
          {info.tables.length === 0
            ? <div className="p-6 text-center text-gray-400">القاعدة فاضية بالفعل — مفيش حاجة تتمسح</div>
            : (
              <table className="erp-table">
                <thead><tr><th>البند</th><th>عدد السجلات</th></tr></thead>
                <tbody>{info.tables.map(t => <tr key={t.table}><td>{NAMES[t.table] || t.table}</td><td>{t.rows}</td></tr>)}</tbody>
              </table>
            )}
          <div className="p-3 text-sm text-gray-600 border-t">
            الحسابات الموجودة: {info.users.map(u => u.username).join('، ')}
          </div>
        </div>
      )}

      {info && (info.tables.length > 0 || others_count > 0) && (
        <form onSubmit={run} className="bg-white rounded-xl shadow-sm p-4 space-y-3">
          {others_count > 0 && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={others} onChange={e => setOthers(e.target.checked)} />
              امسح كمان باقي الحسابات ({others_count}) وسيب حسابي بس
            </label>
          )}
          <div>
            <label className="block text-sm text-gray-600 mb-1">كلمة المرور بتاعتك (للتأكيد)</label>
            <input type="password" autoComplete="current-password" className="erp-input max-w-xs" value={password} onChange={e => setPassword(e.target.value)} />
          </div>
          <button type="submit" disabled={busy || !password} className="erp-btn erp-btn-danger flex items-center gap-1 disabled:opacity-50">
            <MdDeleteForever size={20} /> {busy ? 'جاري النسخ الاحتياطي والمسح...' : 'امسح كل البيانات'}
          </button>
        </form>
      )}
    </div>
  );
}
