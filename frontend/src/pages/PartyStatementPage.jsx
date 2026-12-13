import { useState, useEffect } from 'react';
import { MdPrint } from 'react-icons/md';
import api from '../api/axios';
import { todayStr } from '../utils/today';
import { html, printPage } from '../utils/printPage';
import DateInput from '../components/DateInput';
import { fmtDate } from '../utils/dates';
import { money } from '../utils/money';

// The statement of a party that is both a customer and a supplier: his sales and our purchases in one list, with a
// running NET balance. Positive = he owes us, negative = we owe him. The two separate accounts stay as they are
// (their own statements and balances are unchanged); this is only the combined view.
const KIND = { customer: 'عميل', supplier: 'مورد' };
const side = (n) => { const v = Number(n || 0); return { debit: v > 0 ? v : 0, credit: v < 0 ? -v : 0 }; };

export default function PartyStatementPage({ customerId }) {
  const [data, setData] = useState(null);
  const [dateFrom, setDateFrom] = useState(new Date().getFullYear() + '-01-01');
  const [dateTo, setDateTo] = useState(todayStr());

  useEffect(() => {
    setData(null);
    api.get(`/parties/customer/${customerId}/statement`, { params: { from: dateFrom, to: dateTo } }).then(r => setData(r.data)).catch(() => setData({ error: true }));
  }, [customerId, dateFrom, dateTo]);

  if (!data) return <div className="text-center py-10 text-gray-400">جاري التحميل...</div>;
  if (data.error) return <div className="text-center py-10 text-red-500">تعذّر تحميل كشف الحساب</div>;

  const { rows, summary, customer, supplier } = data;
  const verdict = (n) => (Number(n) > 0 ? `عليه ${money(n)} ج.م` : Number(n) < 0 ? `له ${money(-n)} ج.م` : 'متساوي');

  const handlePrint = () => {
    printPage(html`<html dir="rtl"><head><title>كشف حساب - ${customer.name}</title>
    <style>body{font-family:Cairo,sans-serif;padding:40px;direction:rtl}h1{font-size:20px;text-align:center}table{width:100%;border-collapse:collapse;margin:20px 0}th,td{border:1px solid #333;padding:6px 8px;text-align:right;font-size:13px}th{background:#f0f0f0}.info{display:flex;justify-content:space-between;margin:15px 0;font-size:14px}</style></head><body>
    <h1>كشف حساب (عميل ومورد)</h1>
    <div class="info"><span>الاسم: <strong>${customer.name}</strong></span><span>من: ${dateFrom} إلى: ${dateTo}</span></div>
    <div class="info"><span>كعميل: ${verdict(summary.as_customer)}</span><span>كمورد: ${verdict(summary.as_supplier)}</span><span>الصافي: <strong>${verdict(summary.net)}</strong></span></div>
    <table><thead><tr><th>التاريخ</th><th>الحساب</th><th>البيان</th><th>مدين (عليه)</th><th>دائن (له)</th><th>رصيد مدين</th><th>رصيد دائن</th></tr></thead>
    <tbody>${rows.map(r => html`<tr><td>${r.date || ''}</td><td>${r.account ? KIND[r.account] : ''}</td><td>${r.type} ${r.reference === '-' ? '' : r.reference}${r.isOpening ? ` (كعميل: ${money(r.as_customer)} — كمورد: ${money(r.as_supplier)})` : ''}</td><td>${r.debit ? money(r.debit) : ''}</td><td>${r.credit ? money(r.credit) : ''}</td><td>${side(r.balance).debit ? money(side(r.balance).debit) : ''}</td><td>${side(r.balance).credit ? money(side(r.balance).credit) : ''}</td></tr>`)}</tbody></table>
    </body></html>`);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-gray-800">كشف حساب عميل ومورد — {customer.name}</h1>
      <div className="flex gap-3 flex-wrap items-end">
        <div><label className="form-label">من</label><DateInput className="erp-input" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></div>
        <div><label className="form-label">إلى</label><DateInput className="erp-input" value={dateTo} onChange={e => setDateTo(e.target.value)} /></div>
        <button onClick={handlePrint} className="erp-btn erp-btn-outline flex items-center gap-1"><MdPrint size={18} /> طباعة</button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl shadow-sm p-3"><div className="text-xs text-gray-500">حسابه كعميل</div><div className="font-bold text-lg">{verdict(summary.as_customer)}</div></div>
        <div className="bg-white rounded-xl shadow-sm p-3"><div className="text-xs text-gray-500">حسابه كمورد</div><div className="font-bold text-lg">{verdict(summary.as_supplier)}</div></div>
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-3"><div className="text-xs text-blue-700">الصافي بينكم</div><div className="font-bold text-lg text-blue-900">{verdict(summary.net)}</div></div>
      </div>

      <div className="bg-white rounded-xl shadow-sm overflow-x-auto">
        <table className="erp-table">
          <thead><tr><th>التاريخ</th><th>الحساب</th><th>البيان</th><th>مدين (عليه)</th><th>دائن (له)</th><th>رصيد مدين</th><th>رصيد دائن</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="text-center py-8 text-gray-400">لا توجد حركات</td></tr>}
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="whitespace-nowrap">{fmtDate(r.date)}</td>
                <td>{r.account && <span className={`badge ${r.account === 'customer' ? 'badge-green' : 'badge-yellow'}`}>{KIND[r.account]}</span>}</td>
                <td>
                  <span className="font-medium">{r.type}</span> <span className="font-mono text-sm text-gray-600">{r.reference === '-' ? '' : r.reference}</span>
                  {r.isOpening && <div className="text-xs text-gray-500">كعميل: {verdict(r.as_customer)} — كمورد: {verdict(r.as_supplier)}</div>}
                </td>
                <td className={r.debit ? 'text-red-600 font-medium whitespace-nowrap' : ''}>{r.debit ? money(r.debit) : ''}</td>
                <td className={r.credit ? 'text-green-600 font-medium whitespace-nowrap' : ''}>{r.credit ? money(r.credit) : ''}</td>
                <td className="font-bold whitespace-nowrap">{money(side(r.balance).debit)}</td>
                <td className="font-bold whitespace-nowrap">{money(side(r.balance).credit)}</td>
              </tr>
            ))}
          </tbody>
          {rows.length > 0 && (
            <tfoot><tr className="bg-gray-100 font-bold">
              <td colSpan={3}>الرصيد النهائي (الصافي)</td>
              <td className="text-red-600 whitespace-nowrap">{money(rows.reduce((s, r) => s + Number(r.debit || 0), 0))}</td>
              <td className="text-green-600 whitespace-nowrap">{money(rows.reduce((s, r) => s + Number(r.credit || 0), 0))}</td>
              <td className="text-primary text-lg whitespace-nowrap">{money(side(summary.net).debit)}</td>
              <td className="text-primary text-lg whitespace-nowrap">{money(side(summary.net).credit)}</td>
            </tr></tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
