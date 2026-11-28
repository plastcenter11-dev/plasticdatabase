// Page buttons under a long list (see hooks/usePaged). Nothing is shown when the list fits one page.
export default function Pager({ paged, noun = 'سجل' }) {
  const { page, pages, total, setPage } = paged;
  if (pages <= 1) return null;
  const button = (label, to, off) => (
    <button type="button" className="erp-btn erp-btn-outline py-1 px-3" disabled={off} onClick={() => setPage(to)}>{label}</button>
  );
  return (
    <div className="flex items-center justify-center flex-wrap gap-3 py-3 text-sm text-gray-600 print:hidden">
      {button('الأولى', 1, page <= 1)}
      {button('السابق', page - 1, page <= 1)}
      <span>صفحة {page} من {pages} — {total.toLocaleString()} {noun}</span>
      {button('التالي', page + 1, page >= pages)}
      {button('الأخيرة', pages, page >= pages)}
    </div>
  );
}
