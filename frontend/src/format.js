export const money = (n) =>
  (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
