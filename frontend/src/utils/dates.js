// One date format everywhere on screen and on paper: day/month/year (05/12/2026), whatever language the browser
// is set to. The database and the server keep yyyy-mm-dd; only what people see changes.

const ISO = /^(\d{4})-(\d{2})-(\d{2})/;

// yyyy-mm-dd (or a longer timestamp starting with it) -> dd/mm/yyyy; anything else is shown as it is
export function fmtDate(v) {
  if (v === null || v === undefined || v === '') return '';
  const m = ISO.exec(String(v));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v);
}

// a real calendar day? (no 31/04, no 29/02 outside leap years)
export function isRealDate(y, m, d) {
  if (!(y >= 1900 && y <= 2999 && m >= 1 && m <= 12 && d >= 1)) return false;
  return d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// what a person typed -> yyyy-mm-dd, or null when it is not a whole, real date.
// Accepts 5/12/2026, 05-12-2026, 5.12.26, 05122026, and day/month alone (this year).
export function parseTypedDate(text, thisYear = new Date().getFullYear()) {
  const t = String(text || '').trim().replace(/[٠-٩]/g, c => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
  if (!t) return null;
  let d, m, y;
  const parts = t.split(/[/\-.\s]+/).filter(Boolean);
  if (parts.length >= 2 && parts.every(p => /^\d+$/.test(p))) {
    [d, m, y] = parts.map(Number);
    if (parts.length === 2) y = thisYear;
    else if (parts[2].length <= 2) y = 2000 + y;
  } else if (/^\d{8}$/.test(t)) {
    d = +t.slice(0, 2); m = +t.slice(2, 4); y = +t.slice(4);
  } else if (/^\d{6}$/.test(t)) {
    d = +t.slice(0, 2); m = +t.slice(2, 4); y = 2000 + +t.slice(4);
  } else return null;
  if (!isRealDate(y, m, d)) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
