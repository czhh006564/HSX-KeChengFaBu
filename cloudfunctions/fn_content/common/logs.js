/**
 * 日志脱敏与 180 天留存（S1.3、6.5、Q-09、FR-M7-05、AC-T06）
 * op_logs / notify_log / risk_log 不记录学员姓名与手机号；账号中间掩码、openid 掩码；不提供导出入口。
 */
const { maskAccount, maskOpenid } = require('./mask');

const RETENTION_DAYS = 180;
const LOG_COLLECTIONS = ['op_logs', 'notify_log', 'risk_log'];
const FORBIDDEN_LOG_FIELDS = ['phone', 'manualPhone', 'phoneNumber', 'purePhoneNumber', 'phoneEnc', 'name', 'studentName', 'nickname'];

function retentionCutoff(now) {
  const ts = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  return new Date(ts.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
}

/** 剔除明文字段并脱敏账号/openid；返回值可安全落库 */
function safeLogFields(input) {
  const src = input || {};
  const out = {};
  for (const key of Object.keys(src)) {
    if (FORBIDDEN_LOG_FIELDS.includes(key)) continue;
    if (key === 'openid' || key === 'OPENID') out.openidMasked = maskOpenid(src[key]);
    else if (key === 'account' || key === 'operator') out[key + 'Masked'] = maskAccount(src[key]);
    else out[key] = src[key];
  }
  return out;
}

async function writeOpLog(db, input, now) {
  const ts = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  const doc = Object.assign({ createdAt: ts, expireAt: new Date(ts.getTime() + RETENTION_DAYS * 86400000) }, safeLogFields(input));
  return db.collection('op_logs').add({ data: doc });
}

async function writeNotifyLog(db, input, now) {
  const ts = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  const doc = Object.assign({ createdAt: ts, expireAt: new Date(ts.getTime() + RETENTION_DAYS * 86400000) }, safeLogFields(input));
  return db.collection('notify_log').add({ data: doc });
}

/** 到期清理（S3.3 定时任务调用）；资金相关记录脱敏留存而非硬删，不在本函数范围 */
async function cleanupExpiredLogs(db, now) {
  const cutoff = retentionCutoff(now);
  const results = {};
  for (const name of LOG_COLLECTIONS) {
    const res = await db.collection(name).where({ createdAt: db.command.lt(cutoff) }).remove();
    results[name] = res && res.stats ? res.stats.removed : 0;
  }
  return { cutoff, results };
}

module.exports = {
  RETENTION_DAYS, LOG_COLLECTIONS, FORBIDDEN_LOG_FIELDS,
  retentionCutoff, safeLogFields, writeOpLog, writeNotifyLog, cleanupExpiredLogs
};
