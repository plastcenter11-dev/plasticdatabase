import { useState, useEffect } from 'react';
import { MdSearch, MdPrint } from 'react-icons/md';
import api from '../api/axios';
import SearchableSelect from '../components/SearchableSelect';
import { todayStr } from '../utils/today';
import { html, printPage } from '../utils/printPage';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';

// fixedId: opened from the combined «كشف حساب» screen, which has already picked the account (no picker here then)
export default function SupplierStatementPage({ fixedId = '' } = {}) {
  const [suppliers, setSuppliers] = useState([]);
  const [supplierId, setSupplierId] = useState(fixedId ? String(fixedId) : '');
  const [movements, setMovements] = useState([]);
  const [dateFrom, setDateFrom] = useState(new Date().getFullYear() + '-01-01');
  const [dateTo, setDateTo] = useState(todayStr());
  useEffect(() => { api.get('/suppliers').then(r => setSuppliers(r.data)).catch(() => {}); }, []);

  useEffect(() => {
    if (!supplierId) { setMovements([]); return; }
    api.get(`/suppliers/${supplierId}/statement`, { params: { from: dateFrom, to: dateTo } }).then(r => setMovements(r.data)).catch(() => setMovements([]));
  }, [supplierId, dateFrom, dateTo]);

  const supplierName = suppliers.find(s => s.id === Number(supplierId))?.name || '';

  // Use the balance the backend already computed per row (it correctly
  // folds in the opening/carried-forward balance) rather than recomputing
  // from zero here, which would silently drop that opening amount.
  const rows = movements;
  const balSplit = (b) => { const n = Number(b || 0); const pos = n > 0 ? n : 0; const neg = n < 0 ? -n : 0; return { debit: neg, credit: pos }; };
  const fmt = (n) => Number(n).toLocaleString();

  const typeColor = (type) => {
    if (type === 'فاتورة شراء') return 'text-red-600';
    if (type === 'مرتجع شراء') return 'text-green-600';
    if (type === 'شيك مرتد') return 'text-red-600';
    return 'text-blue-600';
  };

  const handlePrint = () => {
    const printContent = html`<html dir="rtl"><head><title>كشف حساب مورد - ${supplierName}</title>
    <style>body{font-family:Cairo,sans-serif;padding:40px;direction:rtl}h1{font-size:20px;text-align:center}table{width:100%;border-collapse:collapse;margin:20px 0}th,td{border:1px solid #333;padding:6px 8px;text-align:right;font-size:13px}th{background:#f0f0f0}.sub td{background:#f9f9f9;font-size:12px;color:#555}.info{display:flex;justify-content:space-between;margin:15px 0;font-size:14px}</style></head><body>
    <h1>كشف حساب مورد</h1>
    <div class="info"><span>المورد: <strong>${supplierName}</strong></span><span>من: ${dateFrom} إلى: ${dateTo}</span></div>
    <table><thead><tr><th>التاريخ</th><th>البيان</th><th>مدين (عليه)</th><th>دائن (له)</th><th>رصيد مدين</th><th>رصيد دائن</th></tr></thead>
    <tbody>${rows.map(r => html`
      <tr><td>${r.date || ''}</td><td>${r.type} ${r.reference}${r.check_due_date ? ` — استحقاق: ${r.check_due_date}` : ''}${r.check_bounced_date ? ` — ارتداد: ${r.check_bounced_date}` : ''}${r.check_status ? ` (${r.check_status === 'bounced' ? 'مرتد' : r.check_status === 'collected' ? 'تم التحصيل' : 'قيد الانتظار'})` : ''}</td><td>${r.debit ? money(r.debit) : ''}</td><td>${r.credit ? money(r.credit) : ''}</td><td>${fmt(balSplit(r.balance).debit)}</td><td>${fmt(balSplit(r.balance).credit)}</td></tr>
      ${r.items?.length ? html`<tr class="sub"><td colspan="6"><table style="width:100%;font-size:12px"><thead><tr><th>الصنف</th><th>الوزن (كجم)</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${r.items.map(it => html`<tr><td>${it.Item?.name || ''}</td><td>${Number(it.weight || 0) > 0 ? Number(it.weight).toLocaleString() : '—'}</td><td>${Number(it.quantity).toLocaleString()}</td><td>${money(it.price)}</td><td>${money(it.total)}</td></tr>`)}</tbody></table></td></tr>` : ''}
    `)}</tbody></table>
    </body></html>`;
    printPage(printContent);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-gray-800">كشف حساب مورد</h1>
      <div className="flex gap-3 flex-wrap items-end">
        {!fixedId && <div className="min-w-[200px]">
          <label className="form-label">المورد</label>
          <SearchableSelect className="erp-input" value={supplierId} onChange={e => setSupplierId(e.target.value)}>
            <option value="">— اختر المورد —</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </SearchableSelect>
        </div>}
        <div><label className="form-label">من</label><DateInput className="erp-input" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
        <div><label className="form-label">إلى</label><DateInput className="erp-input" value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
        {supplierId && <button onClick={handlePrint} className="erp-btn erp-btn-outline flex items-center gap-1"><MdPrint size={18} /> طباعة</button>}
      </div>

      {!supplierId && <div className="text-center py-16 text-gray-400"><MdSearch size={48} className="mx-auto mb-2 opacity-50" /><p>اختر مورد لعرض كشف الحساب</p></div>}

      {supplierId && (
        <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
          <table className="erp-table">
            <thead><tr><th>التاريخ</th><th>البيان</th><th>مدين (عليه)</th><th>دائن (له)</th><th>رصيد مدين</th><th>رصيد دائن</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="text-center py-8 text-gray-400">لا توجد حركات</td></tr>}
              {rows.map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                  <td>
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`font-medium ${typeColor(r.type)}`}>{r.type}</span> <span className="font-mono text-sm text-gray-600">{r.reference}</span>
                        {r.check_status && (
                          <span className={`badge text-xs ${r.check_status === 'bounced' ? 'badge-red' : r.check_status === 'collected' ? 'badge-green' : 'badge-yellow'}`}>
                            {r.check_status === 'bounced' ? 'مرتد' : r.check_status === 'collected' ? 'تم التحصيل' : 'قيد الانتظار'}
                          </span>
                        )}
                      </div>
                      {r.check_due_date && (
                        <div className="text-xs text-gray-500">تاريخ الاستحقاق: {r.check_due_date}</div>
                      )}
                      {r.check_bounced_date && (
                        <div className="text-xs text-red-500">تاريخ الارتداد: {r.check_bounced_date}</div>
                      )}
                      {r.items?.length > 0 && (
                        <div className="text-xs text-gray-500 pr-2 border-r-2 border-blue-200 space-y-0.5 mt-0.5">
                          {r.items.map((it, j) => {
                            const isPurchase = r.type === 'فاتورة شراء' || r.type === 'مرتجع شراء';
                            const unit = isPurchase && Number(it.weight) > 0
                              ? `${Number(it.weight).toLocaleString()} كجم`
                              : `${Number(it.quantity).toLocaleString()} عدد`;
                            const lineTotal = Number(it.total) || (isPurchase
                              ? Number(it.weight || 0) * Number(it.price || 0)
                              : Number(it.quantity || 0) * Number(it.price || 0));
                            return (
                              <div key={j}>{it.Item?.name || it.item_id} — {unit} × {money(it.price)} = <span className="text-gray-700 font-medium">{lineTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</span></div>
                            );
                          })}
                          {(r.discount > 0 || r.tax_amount > 0) && (
                            <div className="flex gap-3 pt-0.5 border-t border-gray-200 flex-wrap">
                              {r.discount > 0 && <span className="text-red-500">خصم: {Number(r.discount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</span>}
                              {r.tax_amount > 0 && <span className="text-green-600">ضريبة ({r.tax_rate}%): {money(r.tax_amount)} ج.م</span>}
                              <span className="font-bold text-gray-800">الإجمالي: {Number(r.debit || r.credit).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                  <td className={r.debit ? 'text-green-600 font-medium' : ''}>{r.debit ? money(r.debit) : ''}</td>
                  <td className={r.credit ? 'text-red-600 font-medium' : ''}>{r.credit ? money(r.credit) : ''}</td>
                  <td className="font-bold">{fmt(balSplit(r.balance).debit)}</td>
                  <td className="font-bold">{fmt(balSplit(r.balance).credit)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot><tr className="bg-gray-100 font-bold">
                <td colSpan={2}>الرصيد النهائي</td>
                <td className="text-green-600">{rows.reduce((s, r) => s + Number(r.debit), 0).toLocaleString()}</td>
                <td className="text-red-600">{rows.reduce((s, r) => s + Number(r.credit), 0).toLocaleString()}</td>
                <td className="text-primary text-lg">{fmt(balSplit(rows[rows.length-1].balance).debit)}</td>
                <td className="text-primary text-lg">{fmt(balSplit(rows[rows.length-1].balance).credit)}</td>
              </tr></tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}
