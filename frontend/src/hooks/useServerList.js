import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import api from '../api/axios';
import { PAGE_SIZE } from './usePaged';

// A long list that stays on the server: only the page on screen is fetched, and searching, header filters and
// sorting are done there. (With years of data the whole list of delivery notes was 63 MB, and while the server
// prepared it for one person everybody else waited.)

export const TYPING_PAUSE_MS = 300;

// only the filters that are set go into the address
export const listParams = (filters) => Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== '' && v !== null && v !== undefined));

// `filters` are the query values (search, header filters, sort). When they change the list starts at page 1 again.
// reload({ silent: true }) fetches the page on screen again without complaining if it cannot.
export default function useServerList(url, filters = {}) {
  const key = JSON.stringify([url, listParams(filters)]);
  const [state, setState] = useState({ key, page: 1 });
  if (state.key !== key) setState({ key, page: 1 });
  const page = state.key === key ? state.page : 1;
  const [data, setData] = useState({ rows: [], total: 0, pages: 1, page: 1, summary: null, loaded: false });
  const latest = useRef({});
  const asked = useRef(0);   // answers can come back out of order: only the last question counts
  const shownKey = useRef(key);

  const reload = useCallback(async (opts) => {
    const mine = ++asked.current;
    const [address, params] = JSON.parse(latest.current.key);
    try {
      const { data: answer } = await api.get(address, { params: { ...params, page: latest.current.page, limit: PAGE_SIZE } });
      if (mine === asked.current) setData({ ...answer, loaded: true });
    } catch {
      if (mine === asked.current && !opts?.silent) toast.error('خطأ في تحميل البيانات');
    }
  }, []);

  useEffect(() => {
    latest.current = { key, page };
    // wait for a pause in the typing; a page button answers at once
    const typed = shownKey.current !== key;
    shownKey.current = key;
    const timer = setTimeout(reload, typed ? TYPING_PAUSE_MS : 0);
    return () => clearTimeout(timer);
  }, [key, page, reload]);

  return {
    rows: data.rows, total: data.total, pages: data.pages, summary: data.summary, loaded: data.loaded,
    // a page that no longer exists (its rows were deleted) comes back as the last one
    page: Math.min(page, data.pages || 1),
    setPage: (next) => setState({ key, page: next }),
    reload,
  };
}
