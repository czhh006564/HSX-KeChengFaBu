/**
 * 上下文身份解析（S1.3、D-02、2.3、AC-T02）
 * 身份一律取 cloud.getWXContext().OPENID，不接受任何客户端身份参数。
 */
const { AppError, CODES } = require('./errors');

// 客户端 event 中禁止出现的身份/明文字段（D-02、Q-17、AC-T02）
const FORBIDDEN_IDENTITY_FIELDS = [
  'openid', 'OPENID', '_openid', 'unionId', 'unionid', 'UNIONID',
  'appid', 'APPID', 'phone', 'phoneNumber', 'purePhoneNumber', 'phoneEnc', 'phoneHash'
];

/** 存在客户端身份入参时直接抛 INVALID_PARAM，避免静默忽略 */
function assertNoClientIdentity(event) {
  if (!event || typeof event !== 'object') return true;
  for (const field of FORBIDDEN_IDENTITY_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(event, field)) {
      throw new AppError(CODES.INVALID_PARAM, '禁止客户端身份字段 ' + field);
    }
  }
  return true;
}

function getOpenid(cloud, event) {
  assertNoClientIdentity(event);
  const ctx = typeof cloud.getWXContext === 'function' ? cloud.getWXContext() : {};
  const openid = ctx && ctx.OPENID;
  if (!openid) throw new AppError(CODES.NO_IDENTITY);
  return openid;
}

/** 访客可读接口（course.popup / scene.resolve）不依赖 openid，但仍拒绝身份入参 */
function getOptionalOpenid(cloud, event) {
  assertNoClientIdentity(event);
  const ctx = typeof cloud.getWXContext === 'function' ? cloud.getWXContext() : {};
  return (ctx && ctx.OPENID) || '';
}

module.exports = { FORBIDDEN_IDENTITY_FIELDS, assertNoClientIdentity, getOpenid, getOptionalOpenid };
