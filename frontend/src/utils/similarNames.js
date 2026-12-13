// Spotting a name that is already in a list (a customer, a supplier, an item), also when it is written a little
// differently: other spelling of the hamza / ya / ta marbuta, extra spaces, a longer or shorter version of the same
// name («ميمكو» and «ميمكو للتجارة»), or one letter off.

const MARKS = /[\u064B-\u065F\u0670\u0640]/g;   // tashkeel and tatweel

export function normalizeName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(MARKS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function editDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

// { exact, similar }: the records of `records` (each has `id` and `name`) whose name is the same / close to `name`.
// `exclude` is the id of the record being edited (it is not a duplicate of itself).
export function findSimilar(name, records, { exclude = null, limit = 5 } = {}) {
  const n = normalizeName(name);
  const out = { exact: [], similar: [] };
  if (n.length < 2) return out;
  const allowed = n.length >= 9 ? 2 : n.length >= 4 ? 1 : 0;
  for (const r of records || []) {
    if (exclude != null && String(r.id) === String(exclude)) continue;
    const m = normalizeName(r.name);
    if (!m) continue;
    if (m === n) { out.exact.push(r); continue; }
    const contains = n.length >= 3 && m.length >= 3 && (m.includes(n) || n.includes(m));
    if (contains || editDistance(n, m) <= allowed) out.similar.push(r);
  }
  out.exact = out.exact.slice(0, limit);
  out.similar = out.similar.slice(0, limit);
  return out;
}
