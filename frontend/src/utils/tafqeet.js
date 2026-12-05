// An amount in Arabic words, as written on receipts and checks:
//   tafqeet(1250.5) -> "فقط ألف ومائتان وخمسون جنيهًا مصريًا وخمسون قرشًا لا غير"

const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة'];
const TEENS = ['عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر'];
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'];
const HUNDREDS = ['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة', 'تسعمائة'];

// 1..999
function below1000(n) {
  const h = Math.floor(n / 100), r = n % 100;
  const parts = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    if (r < 10) parts.push(ONES[r]);
    else if (r < 20) parts.push(TEENS[r - 10]);
    else { const u = r % 10, t = Math.floor(r / 10); parts.push(u ? `${ONES[u]} و${TENS[t]}` : TENS[t]); }
  }
  return parts.join(' و');
}

// [one, two, 3-10 plural, 11+ singular]
const SCALES = [
  [1e9, ['مليار', 'ملياران', 'مليارات', 'مليار']],
  [1e6, ['مليون', 'مليونان', 'ملايين', 'مليون']],
  [1e3, ['ألف', 'ألفان', 'آلاف', 'ألف']],
];

export function numberToArabicWords(num) {
  let n = Math.floor(Math.abs(Number(num) || 0));
  if (n === 0) return 'صفر';
  const parts = [];
  for (const [size, [one, two, few, many]] of SCALES) {
    const c = Math.floor(n / size);
    n %= size;
    if (!c) continue;
    if (c === 1) parts.push(one);
    else if (c === 2) parts.push(two);
    else if (c <= 10) parts.push(`${below1000(c)} ${few}`);
    else parts.push(`${below1000(c)} ${many}`);
  }
  if (n) parts.push(below1000(n));
  return parts.join(' و');
}

export function tafqeet(amount) {
  const v = Math.round(Math.abs(Number(amount) || 0) * 100);
  const pounds = Math.floor(v / 100), piastres = v % 100;
  let text = 'فقط ';
  if (pounds) text += `${numberToArabicWords(pounds)} جنيهًا مصريًا`;
  if (pounds && piastres) text += ' و';
  if (piastres) text += `${numberToArabicWords(piastres)} قرشًا`;
  if (!pounds && !piastres) text += 'صفر جنيه';
  return `${text} لا غير`;
}
