// A printed voucher for money in or out: cash receipt, cash payment, check received or check given.
// Company details come only from Settings (nothing is filled in when a setting is empty).
import { html, printPage } from './printPage';
import { fmtDate } from './dates';
import { egp } from './money';
import { tafqeet } from './tafqeet';

export function voucherPage({ company = {}, title, number, date, partyLabel, partyName, amount, rows = [], notes }) {
  const ids = [['س . ت', company.company_commercial_reg], ['بطاقة ضريبية', company.company_tax_card], ['ضريبة القيمة المضافة', company.company_vat_no]]
    .filter(([, v]) => v).map(([l, v]) => html`<div>${l} : ${v}</div>`);
  const extra = rows.filter(([, v]) => v !== undefined && v !== null && v !== '').map(([l, v]) => html`<tr><th>${l}</th><td>${v}</td></tr>`);
  return html`<html dir="rtl"><head><title>${title} ${number || ''}</title>
  <style>
    body{font-family:Cairo,sans-serif;padding:30px 40px;direction:rtl;font-size:14px;color:#111}
    .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #333;padding-bottom:8px}
    .company-name{font-size:20px;font-weight:bold}
    .ids{text-align:left;font-size:12px;color:#333}
    h1{text-align:center;font-size:22px;margin:18px 0 6px}
    .meta{display:flex;justify-content:space-between;margin:10px 0 14px;font-size:15px}
    table{width:100%;border-collapse:collapse}
    th,td{border:1px solid #333;padding:9px 12px;text-align:right}
    th{background:#eee;width:28%;font-weight:bold}
    .amount{font-size:20px;font-weight:bold}
    .words{font-weight:bold}
    .sign{display:flex;justify-content:space-between;margin-top:60px;font-size:14px}
    .sign div{width:30%;text-align:center;border-top:1px solid #333;padding-top:6px}
  </style></head><body>
  <div class="header">
    <div><div class="company-name">${company.company_name || ''}</div><div>${company.company_address || ''}</div><div>${company.company_phone || ''}</div></div>
    <div class="ids">${ids}</div>
  </div>
  <h1>${title}</h1>
  <div class="meta"><span>رقم: <strong>${number || '—'}</strong></span><span>التاريخ: <strong>${fmtDate(date)}</strong></span></div>
  <table>
    <tr><th>${partyLabel}</th><td><strong>${partyName || '—'}</strong></td></tr>
    <tr><th>المبلغ</th><td class="amount">${egp(amount)}</td></tr>
    <tr><th>المبلغ بالحروف</th><td class="words">${tafqeet(amount)}</td></tr>
    ${extra}
    ${notes ? html`<tr><th>البيان</th><td>${notes}</td></tr>` : ''}
  </table>
  <div class="sign"><div>المستلم</div><div>المحاسب</div><div>المدير</div></div>
  </body></html>`;
}

export const printVoucher = (opts) => printPage(voucherPage(opts));
