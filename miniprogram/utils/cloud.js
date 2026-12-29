/**
 * 统一云函数调用入口（S1.1、D-02、5.5）
 * - 全站唯一后端访问方式：wx.cloud.callFunction，禁止 wx.cloud.database() 直连 18 个集合。
 * - 服务端统一返回 { code, message, data }；端侧按错误码映射文案，不展示服务端原始错误。
 */
const logger = require('./logger');
const mock = require('./mock');

// H5 预览（IDE 小程序卡片）不支持 wx.cloud，改用同结构演示数据；真机/开发者工具仍走真实云函数
const IS_H5_PREVIEW = typeof window !== 'undefined' && typeof document !== 'undefined';

const ERROR_MESSAGES = {
  OK: '',
  NO_IDENTITY: '身份核验失败，请重新进入小程序',
  INVALID_PARAM: '提交的信息有误，请检查后重试',
  NO_PERMISSION: '暂无操作权限',
  NOT_FOUND: '内容不存在或已下架',
  COURSE_OFFLINE: '课程未发布或已下架',
  COURSE_ENDED: '报名时段已结束',
  QUOTA_FULL: '名额已满，暂不可报名或发起团课',
  ALREADY_JOINED: '你已参与该团',
  GROUP_EXPIRED: '团已到期',
  PAY_TIMEOUT: '支付超时，请重试',
  PAY_NOT_CONFIGURED: '微信支付尚未开通，暂无法在线支付',
  REFUND_NOT_ALLOWED: '当前订单状态不支持退款',
  REFUNDING: '退款处理中',
  OFFLINE_PENDING: '线下缴费待机构确认',
  DELETE_BLOCKED: '存在未完结订单或进行中团，暂不可注销',
  PHONE_CONFLICT: '该手机号已被其他账号使用，请联系客服',
  PHONE_DENIED: '已取消授权，可继续浏览',
  RATE_LIMITED: '操作过于频繁，请稍后再试',
  CONTENT_REJECTED: '内容检测未通过，请修改后重试',
  ACTION_NOT_IMPLEMENTED: '该功能尚未开放',
  INTERNAL_ERROR: '服务暂时不可用，请稍后重试',
  NETWORK_ERROR: '网络连接失败，请检查网络后重试'
};

const TOAST_MS = 2500;

function showToast(message) {
  wx.showToast({ title: message || '服务暂时不可用，请稍后重试', icon: 'none', duration: TOAST_MS });
}

function normalize(result) {
  if (!result || typeof result !== 'object') {
    return { code: 'INTERNAL_ERROR', message: ERROR_MESSAGES.INTERNAL_ERROR, data: null };
  }
  const code = result.code || 'INTERNAL_ERROR';
  return {
    code,
    // 端侧只取映射文案，忽略服务端 message（5.5 / 5.6.3）
    message: ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR,
    data: result.data === undefined ? null : result.data
  };
}

/**
 * 调用云函数。
 * @param {string} name 云函数名，如 'fn_user'
 * @param {string} action 接口名，如 'user.identityCheck'
 * @param {object} payload 业务参数（禁止携带 openid 等身份参数，D-02）
 * @param {{ toast?: boolean }} options toast=true 时失败自动提示
 * @returns {Promise<{code:string,message:string,data:any}>}
 */
async function call(name, action, payload, options) {
  const opts = options || {};
  const body = Object.assign({ action: action }, payload || {});
  let out;
  if (IS_H5_PREVIEW) {
    const raw = await mock.call(name, action, body);
    out = normalize(raw);
    logger.logCloud(name, action, body, out, 'H5预览演示数据');
  } else {
    try {
      const res = await wx.cloud.callFunction({ name, data: body });
      out = normalize(res && res.result);
      logger.logCloud(name, action, body, out);
      if (out.code !== 'OK') {
        let raw;
        try { raw = JSON.stringify(res && res.result); } catch (e) { raw = String(res && res.result); }
        console.warn('[云调用·原始返回] ' + name + '.' + action + ' result=' + raw + ' errMsg=' + (res && res.errMsg));
      }
    } catch (err) {
      console.warn('[cloud.call] ' + name + '.' + action + ' 调用失败（请检查云环境 ID 与云函数是否已部署）',
        err && (err.errCode || err.errMsg || err.message) ? (err.errCode || '') + ' ' + (err.errMsg || err.message) : err);
      out = normalize({ code: 'NETWORK_ERROR' });
      logger.logCloud(name, action, body, out, '调用异常');
    }
  }
  if (out.code !== 'OK' && opts.toast) showToast(out.message);
  return out;
}

function messageOf(code) {
  return ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR;
}

module.exports = { call, showToast, messageOf, normalize, ERROR_MESSAGES, TOAST_MS, IS_H5_PREVIEW };
