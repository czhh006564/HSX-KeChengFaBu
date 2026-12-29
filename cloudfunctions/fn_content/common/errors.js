/**
 * 统一错误码与响应格式（S1.3、5.5、8.5）
 * 口径：需求文档 2.3 示例为 { code, data } 字符串枚举，实施计划 S1.1 要求 { code, message, data }；
 * 采用三字段且 code 保持字符串枚举。端侧 utils/cloud.js 按 code 映射文案，不展示服务端 message。
 */
const CODES = {
  OK: 'OK',
  NO_IDENTITY: 'NO_IDENTITY',
  INVALID_PARAM: 'INVALID_PARAM',
  NO_PERMISSION: 'NO_PERMISSION',
  NOT_FOUND: 'NOT_FOUND',
  COURSE_OFFLINE: 'COURSE_OFFLINE',
  COURSE_ENDED: 'COURSE_ENDED',
  QUOTA_FULL: 'QUOTA_FULL',
  ALREADY_JOINED: 'ALREADY_JOINED',
  GROUP_EXPIRED: 'GROUP_EXPIRED',
  PAY_TIMEOUT: 'PAY_TIMEOUT',
  PAY_NOT_CONFIGURED: 'PAY_NOT_CONFIGURED',
  REFUND_NOT_ALLOWED: 'REFUND_NOT_ALLOWED',
  REFUNDING: 'REFUNDING',
  OFFLINE_PENDING: 'OFFLINE_PENDING',
  DELETE_BLOCKED: 'DELETE_BLOCKED',
  PHONE_CONFLICT: 'PHONE_CONFLICT',
  PHONE_DENIED: 'PHONE_DENIED',
  RATE_LIMITED: 'RATE_LIMITED',
  CONTENT_REJECTED: 'CONTENT_REJECTED',
  ACTION_NOT_IMPLEMENTED: 'ACTION_NOT_IMPLEMENTED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  NETWORK_ERROR: 'NETWORK_ERROR'
};

// 服务端内部描述（不直接展示给用户）
const MESSAGES = {
  OK: '成功',
  NO_IDENTITY: '云函数上下文缺少 OPENID',
  INVALID_PARAM: '参数不合法或携带客户端身份参数',
  NO_PERMISSION: '角色或 token 校验未通过',
  NOT_FOUND: '对象不存在',
  COURSE_OFFLINE: '课程未发布或已下架',
  COURSE_ENDED: '报名时段已结束',
  QUOTA_FULL: '名额不足',
  ALREADY_JOINED: '已参团',
  GROUP_EXPIRED: '团已到期',
  PAY_TIMEOUT: '支付超时',
  PAY_NOT_CONFIGURED: '云支付未开通或未配置商户号',
  REFUND_NOT_ALLOWED: '当前订单状态不支持退款',
  REFUNDING: '退款处理中',
  OFFLINE_PENDING: '线下缴费待确认',
  DELETE_BLOCKED: '存在未完结订单或进行中团',
  PHONE_CONFLICT: 'phoneHash 已被其他 OPENID 占用',
  PHONE_DENIED: '用户拒绝手机号授权',
  RATE_LIMITED: '命中限流窗口',
  CONTENT_REJECTED: '内容安全检测或人工复核未通过',
  ACTION_NOT_IMPLEMENTED: '该接口在当前阶段未实现',
  INTERNAL_ERROR: '服务内部错误',
  NETWORK_ERROR: '网络错误'
};

class AppError extends Error {
  constructor(code, detail) {
    super((MESSAGES[code] || MESSAGES.INTERNAL_ERROR) + (detail ? '：' + detail : ''));
    this.name = 'AppError';
    this.code = CODES[code] ? code : CODES.INTERNAL_ERROR;
    if (detail) this.detail = String(detail);
  }
}

function ok(data) {
  return { code: CODES.OK, message: MESSAGES.OK, data: data === undefined ? null : data };
}

function fail(code, data) {
  const c = CODES[code] ? code : CODES.INTERNAL_ERROR;
  return { code: c, message: MESSAGES[c], data: data === undefined ? null : data };
}

/** 提取 SDK / 运行时异常的可诊断字段（不含任何密钥或业务敏感值） */
function describeError(err) {
  if (!err || typeof err !== 'object') return { raw: String(err) };
  const out = {};
  for (const key of ['name', 'code', 'errCode', 'message', 'errMsg', 'requestId', 'detail', 'statusCode']) {
    if (err[key] !== undefined && err[key] !== '') out[key] = err[key];
  }
  if (err.stack) out.stack = err.stack;
  if (!Object.keys(out).length) out.raw = String(err);
  return out;
}

/** 云函数运行环境关键开关（只回布尔值与系统内置变量，绝不回 API Key 本体） */
function envSnapshot() {
  return {
    TCB_ENV: process.env.TCB_ENV || '',
    TENCENTCLOUD_RUNENV: process.env.TENCENTCLOUD_RUNENV || '',
    hasCLOUDBASE_APIKEY: !!process.env.CLOUDBASE_APIKEY,
    hasWX_CONTEXT_KEYS: !!process.env.WX_CONTEXT_KEYS,
    hasTCB_SECRET: !!(process.env.TCB_SECRET_ID && process.env.TCB_SECRET_KEY)
  };
}

/**
 * 云函数入口统一兜底：AppError → 对应错误码；未知异常不泄露细节。
 * 注意：@cloudbase/js-sdk 抛出的 TcbError 把 code / requestId 放在对象属性上，
 * 只打印 err.stack 会丢失关键诊断信息，必须结构化输出完整错误字段与环境开关。
 */
function toResponse(err, meta) {
  if (err && err.code && CODES[err.code]) return fail(err.code);
  const diagnostic = { action: (meta && meta.action) || '', env: envSnapshot(), error: describeError(err) };
  console.error('[fn] INTERNAL_ERROR 原始异常:', JSON.stringify(diagnostic));
  // 仅显式开启 MPS_DEBUG=1 时把诊断信息回传端侧，便于联调阶段直接在控制台定位；生产默认关闭
  if (process.env.MPS_DEBUG === '1') {
    return Object.assign(fail(CODES.INTERNAL_ERROR), { data: diagnostic });
  }
  return fail(CODES.INTERNAL_ERROR);
}

module.exports = { CODES, MESSAGES, AppError, ok, fail, toResponse };
