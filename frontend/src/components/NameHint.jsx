import { useState, useEffect } from 'react';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { findSimilar } from '../utils/similarNames';

// The customers and suppliers lists, loaded once when `enabled` (a form was opened), for checking a new name.
export function usePartyLists(enabled) {
  const { can } = useAuth();
  const [lists, setLists] = useState({ customers: [], suppliers: [] });
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    (async () => {
      const get = async (module, url) => (can(module, 'view') ? api.get(url).then(r => r.data).catch(() => []) : []);
      const [customers, suppliers] = await Promise.all([get('customers', '/customers'), get('suppliers', '/suppliers')]);
      if (alive) setLists({ customers, suppliers });
    })();
    return () => { alive = false; };
  }, [enabled]);   // eslint-disable-line react-hooks/exhaustive-deps
  return lists;
}

// While a name is typed in a «new» form: shows the records that have the same or a similar name, so the same party
// is not entered twice. `lists` = [{ label: 'عميل', records, exclude, other }]; `other` marks the list of the OTHER
// kind of account (a customer name checked against the suppliers, and the other way round).
export default function NameHint({ name, lists }) {
  const notes = [];
  for (const l of lists) {
    const { exact, similar } = findSimilar(name, l.records, { exclude: l.exclude });
    if (exact.length) {
      notes.push(l.other
        ? { tone: 'blue', key: `${l.label}-x`, text: `فيه ${l.label} بنفس الاسم: ${exact.map(r => r.name).join('، ')}. لو هو نفس الطرف افتح ${l.label === 'مورد' ? 'المورد واضغط «إضافة كعميل»' : 'العميل واضغط «إضافة كمورد»'} بدل ما تسجّله من جديد.` }
        : { tone: 'red', key: `${l.label}-x`, text: `⚠ فيه ${l.label} مسجّل بنفس الاسم بالظبط: ${exact.map(r => r.name).join('، ')}` });
    }
    if (similar.length) notes.push({ tone: 'yellow', key: `${l.label}-s`, text: `أسماء قريبة (${l.label}): ${similar.map(r => r.name).join('، ')}` });
  }
  if (!notes.length) return null;
  const tone = { red: 'bg-red-50 border-red-200 text-red-800', yellow: 'bg-yellow-50 border-yellow-200 text-yellow-800', blue: 'bg-blue-50 border-blue-200 text-blue-800' };
  return (
    <div className="mt-1 space-y-1">
      {notes.map(n => <div key={n.key} className={`text-xs rounded border px-2 py-1 ${tone[n.tone]}`}>{n.text}</div>)}
    </div>
  );
}

// true when saving `name` would repeat the name of a record of `records` (after the user is asked and agrees)
export function confirmDuplicate(name, records, label, exclude = null) {
  const { exact } = findSimilar(name, records, { exclude });
  if (!exact.length) return true;
  return window.confirm(`فيه ${label} مسجّل بنفس الاسم: «${exact[0].name}».\nتحفظ برضه كـ${label} جديد؟`);
}
