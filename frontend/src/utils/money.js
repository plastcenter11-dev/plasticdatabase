// One way to show money everywhere: 1,234.50 (always two decimals), with «ج.م» where a currency is written.
export function money(v) {
  const n = Number(v);
  return (Number.isFinite(n) ? n : 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const egp = (v) => `${money(v)} ج.م`;
