/**
 * fn_timer 定时任务（S3.3、表 7-2、D-08、FR-M7-03、FR-M1-04、Q-07/Q-09/Q-11、AC-F04）
 * 5 分钟粒度；同任务 5 分钟内最多 1 次（risk_log 任务标记幂等）；
 * timer.reconcile 委托 order.reconcile（7.2）；管理员可 force 补跑并告警。
 */
const common = require('./common');

const WINDOW_MS = 5 * 60 * 1000;
const OFFLINE_CONFIRM_HOURS = 48;
const TASK_NAMES = ['timer.scanExpire', 'timer.scanActivity', 'timer.reconcile'];

/** 同任务 5 分钟最多 1 次；force（管理员补跑）跳过窗口但留痕告警 */
async function acquireTask(ctx, task, event) {
  const now = Date.now();
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  const key = 'timer:' + task + ':' + windowStart;
  const exists = await ctx.db.collection('risk_log').where({ key }).count();
  if ((exists.total || 0) > 0 && event.force !== true) return false;
  if (event.force === true) {
    common.assertAdmin(event, [common.ROLES.ADMIN], process.env);
    await common.writeOpLog(ctx.db, { action: 'timer.forceRerun', task, operator: 'admin' });
  }
  await ctx.db.collection('risk_log').add({
    data: {
      key, bizType: 'timer', action: event.force === true ? 'FORCE_RERUN' : 'RUN',
      openid: '', count: 1, window: new Date(windowStart).toISOString(), createdAt: new Date(now)
    }
  });
  return true;
}

async function alert(ctx, action, detail) {
  await common.writeOpLog(ctx.db, { action, result: 'FAILED', detail: String(detail || ''), alertTo: process.env.MPS_ALERT_RECEIVER || '' });
}

/** timer.scanExpire：到期团置失败 + 逐笔原路退款幂等；线下 48 小时超时关闭不计数不退款 */
async function scanExpire(event, ctx) {
  if (!TASK_NAMES.includes('timer.scanExpire')) throw new common.AppError(common.CODES.INTERNAL_ERROR);
  if (!(await acquireTask(ctx, 'timer.scanExpire', event))) return common.ok({ skipped: true, reason: '窗口内已执行' });
  const now = Date.now();
  const groups = await ctx.db.collection('pg_groups').where({
    status: 0, expireAt: ctx.db.command.lt(new Date(now))
  }).limit(100).get();
  let refunded = 0, closed = 0;
  for (const group of groups.data || []) {
    const orders = await ctx.db.collection('orders').where({ groupId: group._id }).limit(100).get();
    for (const order of orders.data || []) {
      if (order.payStatus === 1) {
        // 幂等：refund_log.refundNo 唯一索引 + orderNo 已存在检查
        const exists = await ctx.db.collection('refund_log').where({ orderNo: order.orderNo }).limit(1).get();
        if (exists.data && exists.data[0]) continue;
        const refundNo = await common.nextNumber(ctx.db, common.PREFIXES.refund, new Date());
        await common.withTransaction(async (tr) => {
          await tr.collection('refund_log').add({
            data: { refundNo, orderNo: order.orderNo, openid: order.openid, amount: order.amount, status: 1, reason: 'GROUP_EXPIRED', createdAt: new Date(now) }
          });
          await tr.collection('orders').doc(order._id).update({ data: { payStatus: 2, refundedAt: new Date(now) } });
          await tr.collection('enrollments').where({ orderNo: order.orderNo }).update({ data: { status: 2 } });
        }, { db: ctx.db });
        if (order.payType === 'wechat' && ctx.cloud.cloudPay && ctx.cloud.cloudPay.refund) {
          await ctx.cloud.cloudPay.refund({ outTradeNo: order.orderNo, outRefundNo: refundNo, totalFee: order.amount, refundFee: order.amount });
        }
        try {
          await ctx.cloud.callFunction({
            name: 'fn_notify',
            data: { action: 'notify.send', eventType: 'groupRefund', openid: order.openid, data: { refundNo }, page: 'pages/order/detail' }
          });
        } catch (err) { await alert(ctx, 'timer.notifyFailed', err.message); }
        refunded++;
      } else if (order.payStatus === 0 && order.payType === 'offline') {
        const created = order.createdAt && new Date(order.createdAt).getTime();
        if (!created || now - created > OFFLINE_CONFIRM_HOURS * 3600 * 1000) {
          // 线下超时关闭：不计数、不退款（Q-07）
          await ctx.db.collection('orders').doc(order._id).update({ data: { payStatus: 3, closedAt: new Date(now) } });
          closed++;
        }
      }
    }
    await ctx.db.collection('pg_groups').doc(group._id).update({
      data: { status: 2, failedAt: new Date(now) }
    });
  }
  const result = { scanned: (groups.data || []).length, refunded, offlineClosed: closed };
  await common.writeOpLog(ctx.db, Object.assign({ action: 'timer.scanExpire' }, result));
  if (refunded > 0) await alert(ctx, 'timer.scanExpire.refund', '到期团退款 ' + refunded + ' 笔');
  return common.ok(result);
}

/** timer.scanActivity：课程与弹窗状态迁移、联动下架、op_logs 180 天到期清理 */
async function scanActivity(event, ctx) {
  if (!(await acquireTask(ctx, 'timer.scanActivity', event))) return common.ok({ skipped: true, reason: '窗口内已执行' });
  const now = Date.now();
  const ended = await ctx.db.collection('courses').where({
    status: 2, endTime: ctx.db.command.lt(new Date(now))
  }).limit(100).get();
  let popupsOfflined = 0;
  for (const c of ended.data || []) {
    await ctx.db.collection('courses').doc(c._id).update({ data: { status: 4, endedAt: new Date(now) } });
    // 课程结束联动弹窗下架、团课记录失效（S2.2、表 4-3）
    await ctx.db.collection('popup_config').where({ courseId: c._id, status: 2 })
      .update({ data: { status: 3, activeKey: '', offlineAt: new Date(now) } });
    await ctx.db.collection('group_records').where({ courseId: c._id }).update({ data: { status: 1 } });
    popupsOfflined++;
  }
  const expiredPopups = await ctx.db.collection('popup_config').where({
    status: 2, endTime: ctx.db.command.lt(new Date(now))
  }).limit(100).get();
  for (const p of expiredPopups.data || []) {
    await ctx.db.collection('popup_config').doc(p._id).update({
      data: { status: 4, activeKey: '', endedAt: new Date(now) }
    });
  }
  const cleanup = await common.cleanupExpiredLogs(ctx.db, new Date(now));
  const result = {
    coursesEnded: (ended.data || []).length,
    popupsLinkedOffline: popupsOfflined,
    popupsEnded: (expiredPopups.data || []).length,
    logCleanup: cleanup.results, retentionDays: common.RETENTION_DAYS
  };
  await common.writeOpLog(ctx.db, Object.assign({ action: 'timer.scanActivity' }, result));
  return common.ok(result);
}

/** timer.reconcile：委托 order.reconcile 输出日切差异清单（7.2，不写第二套对账逻辑） */
async function reconcile(event, ctx) {
  if (!(await acquireTask(ctx, 'timer.reconcile', event))) return common.ok({ skipped: true, reason: '窗口内已执行' });
  const r = await ctx.cloud.callFunction({
    name: 'fn_order',
    data: { action: 'order.reconcile', date: event.date || common.dateStamp(new Date()) }
  });
  const result = (r && r.result) || common.fail(common.CODES.INTERNAL_ERROR);
  await common.writeOpLog(ctx.db, { action: 'timer.reconcile', differences: (result.data && result.data.differences || []).length });
  if (result.data && result.data.differences && result.data.differences.length) {
    await alert(ctx, 'timer.reconcile.diff', '日切差异 ' + result.data.differences.length + ' 条');
  }
  return result;
}

module.exports = {
  'timer.scanExpire': scanExpire,
  'timer.scanActivity': scanActivity,
  'timer.reconcile': reconcile,
  WINDOW_MS, TASK_NAMES, acquireTask
};
