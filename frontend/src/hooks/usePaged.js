import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

// A long list is shown a page at a time. The whole list stays loaded, so searching, the header filters, sorting
// and the totals still cover everything; only what is drawn on the screen is limited. (Drawing thousands of rows
// made every key press on those screens take half a second.)

export const PAGE_SIZE = 50;

// the rows of one page; a page number beyond the end (a row was deleted, a filter narrowed the list) is the last
export function pageOf(rows, page, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * size;
  return { rows: rows.slice(start, start + size), page: current, pages, start };
}

// `resetKey` is the filters and the sort order as one value: when it changes the list starts at page 1 again.
// While the browser prints, every row is drawn.
// `fromEnd`: open on the last page (a list in date order, where the newest rows are the ones wanted).
export default function usePaged(rows, resetKey = '', size = PAGE_SIZE, { fromEnd = false } = {}) {
  const key = JSON.stringify(resetKey);
  const first = fromEnd ? Infinity : 1;   // a page beyond the end is shown as the last one
  const [state, setState] = useState({ key, page: first });
  if (state.key !== key) setState({ key, page: first });
  const [printing, setPrinting] = useState(false);

  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const view = printing ? { rows, page: 1, pages: 1, start: 0 } : pageOf(rows, state.key === key ? state.page : first, size);
  return { ...view, total: rows.length, setPage: (page) => setState({ key, page }) };
}
