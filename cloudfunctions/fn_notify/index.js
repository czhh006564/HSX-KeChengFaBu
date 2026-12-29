/**
 * fn_notify 云函数入口（S1.3b、表 7-2）
 * common 由 scripts/sync-common.js 复制到本目录（实施原则 4）；
 * 身份一律取 getWXContext().OPENID，不接受客户端身份参数（D-02、AC-T02）。
 */
const cloud = require('wx-server-sdk');
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const common = require('./common');
const actions = require('./actions');

exports.main = async (event) => {
  const body = event || {};
  try {
    const handler = actions[body.action];
    if (typeof handler !== 'function') {
      // 未知 action 统一返回标准错误码，不写假数据
      return common.fail(common.CODES.ACTION_NOT_IMPLEMENTED, { action: body.action || '' });
    }
    const result = await handler(body, { cloud, db: cloud.database(), common, openapi: common.createOpenapi(cloud) });
    return result && result.code ? result : common.ok(result);
  } catch (err) {
    return common.toResponse(err, { action: body.action || '' });
  }
};
