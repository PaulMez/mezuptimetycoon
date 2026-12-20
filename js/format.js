'use strict';

/* ============================================================
   FORMATTING
   ============================================================ */
// Short notation (designdoc Module 7): 1.2K, 3.4M, 5.6B, 7.8T, then aa, ab ... az, ba ... zz
const SUFFIXES = ['', 'K', 'M', 'B', 'T'];
function suffixOf(tier) {
  if (tier < SUFFIXES.length) return SUFFIXES[tier];
  const i = tier - SUFFIXES.length;
  if (i >= 26 * 26) return null; // past zz
  return String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + i % 26);
}
function fmtNum(n) {
  if (Number.isNaN(n)) return '?';
  if (n < 0) return '-' + fmtNum(-n);
  if (!isFinite(n)) return '∞';
  if (n === 0) return '0';
  if (n < 1) return n < 0.001 ? '<0.001' : String(+n.toPrecision(2));
  if (n < 10) { const r = Math.round(n * 10) / 10; return r < 10 ? (r % 1 ? r.toFixed(1) : String(r)) : '10'; }
  if (n < 1000) { const r = Math.round(n); return r < 1000 ? String(r) : '1.0K'; }
  let tier = Math.floor(Math.log10(n) / 3);
  let scaled = n / Math.pow(1000, tier);
  let digits = scaled < 100 ? 1 : 0;
  // 999.96K rounds to "1000K": carry into the next suffix instead
  if (+scaled.toFixed(digits) >= 1000) { tier++; scaled /= 1000; digits = 1; }
  const suffix = suffixOf(tier);
  if (suffix == null) return n.toExponential(1);
  return scaled.toFixed(digits) + suffix;
}
function fmtDuration(sec) {
  sec = Math.floor(sec);
  if (sec < 60) return sec + 's';
  const m = Math.floor(sec / 60), h = Math.floor(m / 60);
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m ${sec % 60}s`;
}
function fmtMoney(n) {
  const sign = n < 0 ? '-' : '';
  n = Math.abs(n);
  if (n > 0 && n < 0.01) return sign + '$' + +n.toPrecision(1); // upkeep like $0.005/s
  return sign + '$' + (n < 10 ? n.toFixed(2) : fmtNum(n));
}
/** "+1.2K" / "-3" / "+0.05": a signed plain number for effects. */
function fmtDelta(n, fmt = fmtNum) { return (n < 0 ? '-' : '+') + fmt(Math.abs(n)); }
function fmtPct(share) {
  const p = share * 100;
  if (p >= 99.995) return '100%';
  return p.toFixed(p >= 99 ? 2 : 1) + '%';
}
