/**
 * fn_notify 底座（S1.9、表 7-2、FR-M5-01/02、S-01）
 * 5 类事件：报名成功、团长开团成功、好友参团成功、成团开课、未成团退款。
 * 模板 ID 走环境变量占位（docs/env-config.md）；notify_log 脱敏并留存 180 天（Q-09）。
 */
const common = require('./common');

const EVENT_TEMPLATES = {
  enrollSuccess: 'MPS_TPL_ENROLL_SUCCESS',
  leaderGroupCreated: 'MPS_TPL_LEADER_GROUP_CREATED',
  friendJoined: 'MPS_TPL_FRIEND_JOINED',
  groupFormed: 'MPS_TPL_GROUP_FORMED',
  groupRefund: 'MPS_TPL_GROUP_REFUND'
};
const MAX_RETRY = 3;

function templateId(eventType) {
  const key = EVENT_TEMPLATES[eventType];
  if (!key) throw new common.AppError(common.CODES.INVALID_PARAM, '未知事件类型');
  const id = process.env[key];
  if (!id || id.endsWith('PLACEHOLDER')) {
    throw new common.AppError(common.CODES.INTERNAL_ERROR, '订阅模板 ID 未配置：' + key);
  }
  return id;
}

/** notify.subscribe：授权记录与次数登记；拒绝授权不阻断业务流程（S-11、IX-05） */
async function subscribe(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  if (!event.templateId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 templateId');
  const now = new Date();
  const res = await ctx.db.collection('subscriptions')
    .where({ openid, templateId: event.templateId }).limit(1).get();
  const doc = res.data && res.data[0];
  if (doc) {
    await ctx.db.collection('subscriptions').doc(doc._id).update({
      data: { remaining: (doc.remaining || 0) + 1, updatedAt: now }
    });
  } else {
    await ctx.db.collection('subscriptions').add({
      data: { openid, templateId: event.templateId, remaining: 1, createdAt: now, updatedAt: now }
    });
  }
  return common.ok({ subscribed: true, templateId: event.templateId });
}

/** notify.send：系统内部发送，扣减次数、写 notify_log；已注销用户不再下发（6.5） */
async function send(event, ctx) {
  const { openid, eventType, data, page } = event;
  if (!openid || !eventType) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 openid / eventType');
  const deleted = await ctx.db.collection('users').where({ _openid: openid }).count();
  if ((deleted.total || 0) === 0) return common.ok({ sent: false, reason: 'USER_DELETED' });
  const id = templateId(eventType);
  const sub = await ctx.db.collection('subscriptions').where({ openid, templateId: id }).limit(1).get();
  const doc = sub.data && sub.data[0];
  if (!doc || (doc.remaining || 0) <= 0) return common.ok({ sent: false, reason: 'NO_SUBSCRIPTION' });

  await ctx.openapi.subscribeMessage.send({ touser: openid, templateId: id, page: page || '', data: data || {} });
  await ctx.db.collection('subscriptions').doc(doc._id).update({
    data: { remaining: (doc.remaining || 1) - 1, updatedAt: new Date() }
  });
  await common.writeNotifyLog(ctx.db, { openid, eventType, status: 1, retryCount: 0 });
  return common.ok({ sent: true, eventType });
}

/** notify.retry：有限重试（≤3 次），幂等按 notifyId */
async function retry(event, ctx) {
  if (!event.notifyId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 notifyId');
  const log = await ctx.db.collection('notify_log').doc(event.notifyId).get().catch(() => null);
  const doc = log && log.data;
  if (!doc) throw new common.AppError(common.CODES.NOT_FOUND);
  const count = doc.retryCount || 0;
  if (count >= MAX_RETRY || doc.status === 1) {
    return common.ok({ retried: false, retryCount: count });
  }
  const r = await ctx.openapi.subscribeMessage.send({
    touser: doc.openid, templateId: doc.templateId, page: doc.page || '', data: doc.data || {}
  });
  await ctx.db.collection('notify_log').doc(event.notifyId).update({
    data: { status: r && r.errCode === 0 ? 1 : doc.status, retryCount: count + 1, updatedAt: new Date() }
  });
  return common.ok({ retried: true, retryCount: count + 1 });
}

module.exports = {
  'notify.subscribe': subscribe,
  'notify.send': send,
  'notify.retry': retry,
  EVENT_TEMPLATES, MAX_RETRY, templateId
};
