/**
 * 展示层格式化（S1.1）。仅格式化服务端返回值，不产生业务判定（D-01、4.3）。
 */
function fen2yuan(fen) {
  const n = Number(fen);
  return (Number.isFinite(n) ? n / 100 : 0).toFixed(2);
}

function yuanParts(fen) {
  const text = fen2yuan(fen);
  const i = text.indexOf('.');
  return { int: text.slice(0, i), dec: text.slice(i) };
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDate(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
    ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

/** 倒计时展示；剩余时间由服务端返回（D-01、5.5） */
function countdown(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  return { hh: pad2(Math.floor(s / 3600)), mm: pad2(Math.floor((s % 3600) / 60)), ss: pad2(s % 60) };
}

module.exports = { fen2yuan, yuanParts, formatDate, countdown, pad2 };
