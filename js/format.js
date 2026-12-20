'use strict';

/* ============================================================
   FORMATTING
   ============================================================ */
const SUFFIXES = ['', 'K', 'M', 'B', 'T'];
function fmtNum(n) {
  if (!isFinite(n)) return '∞';
  if (n < 1000) return n < 10 ? n.toFixed(n % 1 === 0 ? 0 : 1) : Math.floor(n).toString();
  const tier = Math.floor(Math.log10(n) / 3);
  const scaled = n / Math.pow(1000, tier);
  let suffix;
  if (tier < SUFFIXES.length) suffix = SUFFIXES[tier];
  else {
    const i = tier - SUFFIXES.length;
    suffix = String.fromCharCode(97 + Math.floor(i / 26) % 26) + String.fromCharCode(97 + i % 26);
  }
  return scaled.toFixed(scaled < 100 ? 1 : 0) + suffix;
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
  return sign + '$' + (n < 10 ? n.toFixed(2) : fmtNum(n));
}
