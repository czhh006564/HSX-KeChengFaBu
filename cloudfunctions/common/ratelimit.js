/**
 * 限流与风控留痕（S1.3、D-14、7.4、FR-M7-04、Q-11）
 * 按 openid + 业务 + 时间窗限流发起团课/参与团课/分享，命中写 risk_log；不以 IP/设备为依据。
 * 弹窗展示/点击按 openid + popup + 时间窗写 risk_log 留痕，但不纳入 D-14 限流（4.1.6）。
 */
const { AppError, CODES } = require('./errors');
const { maskOpenid } = require('./mask');

const DEFAULT_WINDOW_MS = 5 * 60 * 1000;

function windowStart(now, windowMs) {
  const ms = Number(windowMs) > 0 ? Number(windowMs) : DEFAULT_WINDOW_MS;
  return new Date(Math.floor(Number(now) / ms) * ms);
}

function windowKey(openid, bizType, now, windowMs) {
  return [openid, bizType, windowStart(now, windowMs).getTime()].join(':');
}

function isRateLimited(count, max) {
  return Number(count) >= (Number(max) > 0 ? Number(max) : Number.MAX_SAFE_INTEGER);
}

/**
 * 检查并留痕；db 可注入以便单测。
 * 命中限流返回 { limited: true }，业务侧统一返回 RATE_LIMITED，不暴露风控细节。
 */
async function checkRateLimit(db, options) {
  const { openid, bizType, max, windowMs, now } = options;
  if (!openid || !bizType) throw new AppError(CODES.INVALID_PARAM, '缺少 openid 或 bizType');
  const ts = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  const start = windowStart(ts, windowMs);
  const key = windowKey(openid, bizType, ts, windowMs);
  const coll = db.collection('risk_log');
  const existing = await coll.where({ key: key }).count();
  const count = existing && typeof existing.total === 'number' ? existing.total : 0;
  const limited = isRateLimited(count, max);
  await coll.add({
    data: {
      key: key,
      openid: maskOpenid(openid),
      bizType: bizType,
      window: start.toISOString(),
      count: count + 1,
      action: limited ? 'RATE_LIMITED' : 'PASS',
      createdAt: ts
    }
  });
  return { limited, count, windowKey: key };
}

/** 弹窗展示/关闭/点击留痕（不纳入 D-14 限流，Q-10、4.1.6） */
async function logPopupRisk(db, options) {
  const { openid, configId, action, now } = options;
  const ts = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  await db.collection('risk_log').add({
    data: {
      key: 'popup:' + (configId || '') + ':' + windowStart(ts).getTime(),
      openid: maskOpenid(openid || ''),
      bizType: 'popup',
      action: action || 'show',
      count: 1,
      createdAt: ts,
      rateLimited: false
    }
  });
}

module.exports = { DEFAULT_WINDOW_MS, windowStart, windowKey, isRateLimited, checkRateLimit, logPopupRisk };
