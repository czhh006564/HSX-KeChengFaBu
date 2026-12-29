/**
 * 幂等键校验（S1.3、4.3、FR-M7-02、表 6-7）
 * 4 类唯一键：orderNo、idempotencyKey、refundNo、recordNo；
 * 重复回调 / 重复线下确认不得重复计数、成团、生成团课记录或退款。
 */
const { AppError, CODES } = require('./errors');

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function assertIdempotencyKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new AppError(CODES.INVALID_PARAM, 'idempotencyKey 需为 8~64 位字母数字/下划线/连字符');
  }
  return key;
}

/** 已存在记录时判定为重复请求；业务侧据此返回首次结果，不重复执行状态迁移 */
function isDuplicate(existing) {
  if (!existing) return false;
  if (Array.isArray(existing.data)) return existing.data.length > 0;
  if (Array.isArray(existing)) return existing.length > 0;
  return true; // 单条文档对象
}

function duplicateResponse(firstResult) {
  // 重复请求返回首次结果，语义与首次成功一致（4.3）
  return firstResult || null;
}

module.exports = { KEY_PATTERN, assertIdempotencyKey, isDuplicate, duplicateResponse };
