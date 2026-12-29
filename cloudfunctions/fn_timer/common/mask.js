/**
 * 脱敏工具（S1.3、6.5、Q-09、Q-14、AC-T06）
 * 服务端返回时脱敏；op_logs / notify_log / risk_log / 看板均不输出手机号与学员姓名。
 */
function maskName(name) {
  if (!name) return '';
  return String(name).trim().slice(0, 1) + '**';
}

/** 账号中间/尾部掩码，形如 ops_z*** */
function maskAccount(account) {
  const s = String(account || '');
  if (!s) return '';
  return s.slice(0, Math.min(5, s.length)) + '***';
}

/** openid 掩码，形如 u_3f***a9 */
function maskOpenid(openid) {
  const s = String(openid || '');
  if (s.length < 5) return 'u_***';
  return 'u_' + s.slice(0, 2) + '***' + s.slice(-2);
}

/** 手机号脱敏，形如 138****5678（仅展示，不落日志） */
function maskPhone(phone) {
  const s = String(phone || '');
  if (s.length < 7) return '***';
  return s.slice(0, 3) + '****' + s.slice(-4);
}

/** 团成员列表：上限 20 人，超出展示「等 N 人」（Q-14） */
function maskMembers(names, max) {
  const limit = Number.isInteger(max) && max > 0 ? max : 20;
  const rows = (Array.isArray(names) ? names : []).map(maskName);
  const list = rows.slice(0, limit);
  const extra = rows.length - list.length;
  return { list, total: rows.length, extraText: extra > 0 ? '等 ' + rows.length + ' 人' : '' };
}

module.exports = { maskName, maskAccount, maskOpenid, maskPhone, maskMembers };
