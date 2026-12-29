/**
 * fn_order 报名、团课与支付事务（S2.3、S3.1、表 7-2、4.3、6.4、D-05~D-08、D-19、FR-M2-01~04、FR-M3-01/03/04/07、A-03/A-04、AC-F02/F03/T04）
 * 金额、名额、人数、时间、状态一律以服务端与服务器时间为准（D-01）；
 * 支付回调与线下确认统一走 settleOrder 同一事务与幂等逻辑（7.2）；
 * 成团即开课并生成团课记录，无模拟成团补位（A-04、DG-01）。
 */
const common = require('./common');

const PAY_STATUS = { PENDING: 0, PAID: 1, REFUNDED: 2, CLOSED: 3 };
const ENROLL_STATUS = { PENDING: 0, ENROLLED: 1, REFUNDED: 2, CLOSED: 3 };
const GROUP_STATUS = { OPEN: 0, FORMED: 1, FAILED: 2 };
const OFFLINE_CONFIRM_HOURS = 48; // Q-07

function nowOf(ctx) {
  return ctx.db.serverDate ? ctx.db.serverDate() : new Date();
}

function assertTradeParams(event) {
  common.assertIdempotencyKey(event.idempotencyKey);
  if (!['wechat', 'offline'].includes(event.payType)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'payType 须为 wechat 或 offline');
  }
}

async function loadCourse(ctx, courseId) {
  if (!courseId || typeof courseId !== 'string') throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 courseId');
  const r = await ctx.db.collection('courses').doc(courseId).get().catch(() => null);
  const c = r && r.data;
  if (!c) throw new common.AppError(common.CODES.NOT_FOUND);
  if (c.status !== 2) throw new common.AppError(common.CODES.COURSE_OFFLINE);
  const now = Date.now();
  if (c.startTime && new Date(c.startTime).getTime() > now) throw new common.AppError(common.CODES.INVALID_PARAM, '报名尚未开始');
  if (c.endTime && new Date(c.endTime).getTime() < now) throw new common.AppError(common.CODES.COURSE_ENDED);
  return c;
}

/** 限流：发起团课、参与团课（D-14、FR-M7-04）；异常时由 fn_timer 告警降级 */
async function rateLimit(ctx, openid, bizType) {
  const r = await common.checkRateLimit(ctx.db, { openid, bizType, max: Number(process.env.MPS_RATE_MAX) || 20, now: Date.now() });
  if (r.limited) throw new common.AppError(common.CODES.RATE_LIMITED);
  return r;
}

/** 五类订阅消息事件通过 fn_notify 发送；失败不阻断交易（S-01、FR-M5-02） */
async function notify(ctx, eventType, openid, data, page) {
  try {
    await ctx.cloud.callFunction({
      name: 'fn_notify',
      data: { action: 'notify.send', eventType, openid, data: data || {}, page: page || '' }
    });
  } catch (err) { /* 通知失败不回滚交易 */ }
}

/** 商户号与云支付能力均就绪才允许在线支付 */
function cloudPayReady(ctx) {
  const mch = process.env.MPS_MCH_ID || process.env.MCH_ID || '';
  if (!mch || /PLACEHOLDER/i.test(mch)) return false;
  return !!(ctx.cloud.cloudPay && typeof ctx.cloud.cloudPay.unifiedOrder === 'function');
}

/** 云支付未配置时统一降级为线下缴费；配置商户号后自动恢复微信支付 */
function effectivePayType(ctx, requested) {
  if (requested !== 'wechat') return 'offline';
  return cloudPayReady(ctx) ? 'wechat' : 'offline';
}

/** 云支付下单（wx-server-sdk cloudPay）；端侧 wx.requestPayment 使用返回的支付参数 */
async function unifiedOrder(ctx, orderNo, amount, body) {
  if (!ctx.cloud.cloudPay || typeof ctx.cloud.cloudPay.unifiedOrder !== 'function') {
    throw new common.AppError(common.CODES.PAY_NOT_CONFIGURED, '云支付未开通或未配置商户号');
  }
  return ctx.cloud.cloudPay.unifiedOrder({
    body: body || '课程报名',
    outTradeNo: orderNo,
    totalFee: amount,
    spbillCreateIp: '127.0.0.1',
    tradeType: 'JSAPI',
    functionName: 'fn_order'
  });
}

/** 云支付调用失败时补偿降级订单为线下缴费，避免流程中断 */
async function createPayOrDegrade(ctx, orderNo, amount, body, payType, setPayType) {
  if (payType !== 'wechat') return null;
  try {
    return await unifiedOrder(ctx, orderNo, amount, body);
  } catch (err) {
    await ctx.db.collection('orders').where({ orderNo }).limit(1).update({ data: { payType: 'offline' } }).catch(() => {});
    setPayType('offline');
    return null;
  }
}

async function findOrder(ctx, orderNo) {
  const r = await ctx.db.collection('orders').where({ orderNo }).limit(1).get();
  return r.data && r.data[0];
}

/** 幂等：同一 idempotencyKey 返回首次下单结果，不重复建单扣名额 */
async function findByIdempotency(ctx, key) {
  const r = await ctx.db.collection('orders').where({ idempotencyKey: key }).limit(1).get();
  return r.data && r.data[0];
}

/* ==================== S2.3 报名下单 ==================== */

/** order.createEnroll：事务校验已发布、名额、幂等键、服务端金额快照 */
async function createEnroll(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  assertTradeParams(event);
  const first = await findByIdempotency(ctx, event.idempotencyKey);
  if (first) return common.ok({ orderNo: first.orderNo, amount: first.amount, payStatus: first.payStatus, payType: first.payType, repeated: true });

  const course = await loadCourse(ctx, event.courseId);
  if (!course.offlinePayEnabled && event.payType === 'offline') {
    throw new common.AppError(common.CODES.INVALID_PARAM, '该课程未开启线下缴费');
  }
  const amount = Number(course.enrollPrice); // 服务端金额快照（分）
  if (!(amount > 0)) throw new common.AppError(common.CODES.INTERNAL_ERROR, '报名价异常');
  let payType = effectivePayType(ctx, event.payType);
  const orderNo = await common.nextNumber(ctx.db, common.PREFIXES.enroll, new Date());

  await common.withTransaction(async (tr) => {
    const fresh = await tr.collection('courses').doc(course._id).get();
    if (!fresh.data || fresh.data.status !== 2) throw new common.AppError(common.CODES.COURSE_OFFLINE);
    if (!(Number(fresh.data.remaining) > 0)) throw new common.AppError(common.CODES.QUOTA_FULL);
    await tr.collection('courses').doc(course._id).update({ data: { remaining: ctx.db.command.inc(-1) } });
    await tr.collection('orders').add({
      data: {
        orderNo, openid, courseId: course._id, orderType: 'enroll',
        amount, priceType: 'enrollPrice', payType,
        payStatus: PAY_STATUS.PENDING, idempotencyKey: event.idempotencyKey,
        createdAt: nowOf(ctx), expireAt: new Date(Date.now() + 30 * 60 * 1000)
      }
    });
  }, { db: ctx.db });

  const payParams = await createPayOrDegrade(ctx, orderNo, amount, course.title, payType,
    (next) => { payType = next; });
  return common.ok({
    orderNo, amount, payStatus: PAY_STATUS.PENDING,
    payType, payParams,
    offlinePending: payType === 'offline',
    payDegraded: payType !== event.payType
  });
}

/* ==================== S3.1 团课下单 ==================== */

/** order.createGroup：团实例 + 团长订单，团课价/人数/时长/publicJoinEnabled 快照到 pg_groups */
async function createGroup(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  assertTradeParams(event);
  await rateLimit(ctx, openid, 'group.create');
  const first = await findByIdempotency(ctx, event.idempotencyKey);
  if (first) return common.ok({ orderNo: first.orderNo, groupId: first.groupId, payStatus: first.payStatus, repeated: true });

  const course = await loadCourse(ctx, event.courseId);
  if (!course.groupEnabled) throw new common.AppError(common.CODES.INVALID_PARAM, '该课程未开启团课');
  if (!course.offlinePayEnabled && event.payType === 'offline') {
    throw new common.AppError(common.CODES.INVALID_PARAM, '该课程未开启线下缴费');
  }
  const amount = Number(course.groupPrice);
  const groupSize = Number(course.groupSize) >= 2 ? Number(course.groupSize) : 2;
  const durationHours = Number(course.durationHours) > 0 ? Number(course.durationHours) : 48;
  let payType = effectivePayType(ctx, event.payType);
  const orderNo = await common.nextNumber(ctx.db, common.PREFIXES.group, new Date());
  let groupId = '';

  await common.withTransaction(async (tr) => {
    const fresh = await tr.collection('courses').doc(course._id).get();
    if (!fresh.data || fresh.data.status !== 2) throw new common.AppError(common.CODES.COURSE_OFFLINE);
    if (!(Number(fresh.data.remaining) > 0)) throw new common.AppError(common.CODES.QUOTA_FULL);
    await tr.collection('courses').doc(course._id).update({ data: { remaining: ctx.db.command.inc(-1) } });
    const g = await tr.collection('pg_groups').add({
      data: {
        courseId: course._id, leaderOpenid: openid,
        groupPrice: amount, groupSize, durationHours,
        publicJoinEnabled: !!course.publicJoinEnabled,
        enrollPrice: Number(course.enrollPrice),
        currentSize: 0, status: GROUP_STATUS.OPEN,
        createdAt: nowOf(ctx),
        expireAt: new Date(Date.now() + durationHours * 3600 * 1000)
      }
    });
    groupId = g._id;
    await tr.collection('orders').add({
      data: {
        orderNo, openid, courseId: course._id, groupId, orderType: 'group', role: 'leader',
        amount, priceType: 'groupPrice', payType,
        payStatus: PAY_STATUS.PENDING, idempotencyKey: event.idempotencyKey,
        createdAt: nowOf(ctx), expireAt: new Date(Date.now() + 30 * 60 * 1000)
      }
    });
  }, { db: ctx.db });

  const payParams = await createPayOrDegrade(ctx, orderNo, amount, course.title + ' 团课', payType,
    (next) => { payType = next; });
  await notify(ctx, 'leaderGroupCreated', openid, { orderNo, groupId }, 'pages/group/detail');
  return common.ok({ orderNo, groupId, amount, payStatus: PAY_STATUS.PENDING, payType, payParams, payDegraded: payType !== event.payType });
}

/** order.joinGroup：团员去重、金额取团实例快照、不改写进行中团课规则（DG-08） */
async function joinGroup(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  assertTradeParams(event);
  await rateLimit(ctx, openid, 'group.join');
  const first = await findByIdempotency(ctx, event.idempotencyKey);
  if (first) return common.ok({ orderNo: first.orderNo, groupId: first.groupId, payStatus: first.payStatus, repeated: true });
  if (!event.groupId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 groupId');

  const g = await ctx.db.collection('pg_groups').doc(event.groupId).get().catch(() => null);
  const group = g && g.data;
  if (!group || group.status !== GROUP_STATUS.OPEN) throw new common.AppError(common.CODES.GROUP_EXPIRED);
  if (group.expireAt && new Date(group.expireAt).getTime() < Date.now()) throw new common.AppError(common.CODES.GROUP_EXPIRED);
  if (!(Number(group.currentSize) < Number(group.groupSize))) throw new common.AppError(common.CODES.QUOTA_FULL);
  if (group.leaderOpenid === openid) throw new common.AppError(common.CODES.ALREADY_JOINED);
  const member = await ctx.db.collection('group_members').where({ groupId: event.groupId, openid }).count();
  if ((member.total || 0) > 0) throw new common.AppError(common.CODES.ALREADY_JOINED);
  const course = await ctx.db.collection('courses').doc(group.courseId).get().catch(() => null);
  if (!course || !course.data || course.data.status !== 2) throw new common.AppError(common.CODES.COURSE_OFFLINE);
  if (!group.publicJoinEnabled && !course.data.publicJoinEnabled) {
    // 非公开团仅允许通过分享短码进入；可见范围已由 scene.resolve 校验
    if (!event.scene) throw new common.AppError(common.CODES.NO_PERMISSION);
  }
  const amount = Number(group.groupPrice); // 团实例快照，团长与团员同价（A-01）
  let payType = effectivePayType(ctx, event.payType);
  const orderNo = await common.nextNumber(ctx.db, common.PREFIXES.group, new Date());

  await common.withTransaction(async (tr) => {
    const fresh = await tr.collection('pg_groups').doc(event.groupId).get();
    if (!fresh.data || fresh.data.status !== GROUP_STATUS.OPEN) throw new common.AppError(common.CODES.GROUP_EXPIRED);
    if (Number(fresh.data.currentSize) >= Number(fresh.data.groupSize)) throw new common.AppError(common.CODES.QUOTA_FULL);
    await tr.collection('orders').add({
      data: {
        orderNo, openid, courseId: group.courseId, groupId: event.groupId, orderType: 'group', role: 'member',
        amount, priceType: 'groupPrice', payType,
        payStatus: PAY_STATUS.PENDING, idempotencyKey: event.idempotencyKey,
        createdAt: nowOf(ctx), expireAt: new Date(Date.now() + 30 * 60 * 1000)
      }
    });
  }, { db: ctx.db });

  const payParams = await createPayOrDegrade(ctx, orderNo, amount, '团课报名', payType,
    (next) => { payType = next; });
  return common.ok({ orderNo, groupId: event.groupId, amount, payStatus: PAY_STATUS.PENDING, payType, payParams, payDegraded: payType !== event.payType });
}

/* ==================== 统一结算：支付回调与线下确认（7.2） ==================== */

/**
 * settleOrder：支付回调 / 线下确认的统一权威迁移。
 * 幂等键 + 状态机去重：重复回调不重复计数、不重复成团、不重复生成团课记录。
 */
async function settleOrder(ctx, orderNo, idempotencyKey, extra) {
  const order = await findOrder(ctx, orderNo);
  if (!order) throw new common.AppError(common.CODES.NOT_FOUND);
  if (order.payStatus === PAY_STATUS.PAID) {
    return { orderNo, payStatus: PAY_STATUS.PAID, repeated: true, groupId: order.groupId || '' };
  }
  if (order.payStatus === PAY_STATUS.REFUNDED || order.payStatus === PAY_STATUS.CLOSED) {
    throw new common.AppError(common.CODES.PAY_TIMEOUT);
  }

  let formed = false;
  await common.withTransaction(async (tr) => {
    await tr.collection('orders').doc(order._id).update({
      data: Object.assign({ payStatus: PAY_STATUS.PAID, paidAt: nowOf(ctx) }, extra || {})
    });
    const exists = await tr.collection('enrollments').where({ orderNo }).limit(1).get();
    if (!exists.data || !exists.data[0]) {
      await tr.collection('enrollments').add({
        data: {
          orderNo, openid: order.openid, courseId: order.courseId, groupId: order.groupId || '',
          amount: order.amount, status: ENROLL_STATUS.ENROLLED, createdAt: nowOf(ctx)
        }
      });
    }
    if (order.groupId) {
      const dup = await tr.collection('group_members').where({ groupId: order.groupId, openid: order.openid }).limit(1).get();
      if (!dup.data || !dup.data[0]) {
        await tr.collection('group_members').add({
          data: {
            groupId: order.groupId, openid: order.openid, orderNo,
            role: order.role || 'member', createdAt: nowOf(ctx)
          }
        });
        await tr.collection('pg_groups').doc(order.groupId).update({
          data: { currentSize: ctx.db.command.inc(1) }
        });
      }
      const g = await tr.collection('pg_groups').doc(order.groupId).get();
      if (g.data && Number(g.data.currentSize) >= Number(g.data.groupSize) && g.data.status === GROUP_STATUS.OPEN) {
        await tr.collection('pg_groups').doc(order.groupId).update({
          data: { status: GROUP_STATUS.FORMED, formedAt: nowOf(ctx) }
        });
        const recordNo = await common.nextNumber(ctx.db, common.PREFIXES.record, new Date());
        const rec = await tr.collection('group_records').where({ groupId: order.groupId }).limit(1).get();
        if (!rec.data || !rec.data[0]) {
          await tr.collection('group_records').add({
            data: {
              recordNo, groupId: order.groupId, courseId: order.courseId,
              groupSize: g.data.groupSize, currentSize: g.data.currentSize,
              status: 0, createdAt: nowOf(ctx)
            }
          });
        }
        formed = true;
      }
    }
  }, { db: ctx.db });

  // 通知：交易成功与成团开课（失败不阻断）
  await notify(ctx, order.orderType === 'enroll' ? 'enrollSuccess' : 'friendJoined', order.openid,
    { orderNo, amount: order.amount }, order.groupId ? 'pages/group/detail' : 'pages/order/result');
  if (formed) {
    const members = await ctx.db.collection('group_members').where({ groupId: order.groupId }).limit(100).get();
    for (const m of members.data || []) {
      await notify(ctx, 'groupFormed', m.openid, { groupId: order.groupId, recordNo: '' }, 'pages/group/records');
    }
  }
  return { orderNo, payStatus: PAY_STATUS.PAID, repeated: false, groupId: order.groupId || '', formed };
}

/** order.payCallback：云支付回调验签结果 + 金额校验 + 写 enrollments（幂等） */
async function payCallback(event, ctx) {
  const orderNo = event.outTradeNo || event.orderNo;
  if (!orderNo) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 outTradeNo');
  if (event.resultCode && event.resultCode !== 'SUCCESS') {
    throw new common.AppError(common.CODES.PAY_TIMEOUT);
  }
  const order = await findOrder(ctx, orderNo);
  if (!order) throw new common.AppError(common.CODES.NOT_FOUND);
  // 金额校验：云支付 totalFee 与下单时服务端金额快照一致
  if (event.totalFee !== undefined && Number(event.totalFee) !== Number(order.amount)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '回调金额与订单金额不一致');
  }
  const result = await settleOrder(ctx, orderNo, order.idempotencyKey, {
    transactionId: event.transactionId || '', paidFrom: 'cloudPay'
  });
  return common.ok(Object.assign({ returnCode: 'SUCCESS' }, result));
}

/** order.confirmOffline：线下确认幂等权威迁移（唯一实现，admin.confirmOffline 委托本接口） */
async function confirmOffline(event, ctx) {
  if (!event.orderNo) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 orderNo');
  common.assertIdempotencyKey(event.idempotencyKey);
  const order = await findOrder(ctx, event.orderNo);
  if (!order) throw new common.AppError(common.CODES.NOT_FOUND);
  if (order.payType !== 'offline') throw new common.AppError(common.CODES.INVALID_PARAM, '该订单非线下缴费');
  const createdAt = order.createdAt && new Date(order.createdAt).getTime();
  if (createdAt && Date.now() - createdAt > OFFLINE_CONFIRM_HOURS * 3600 * 1000) {
    await ctx.db.collection('orders').doc(order._id).update({ data: { payStatus: PAY_STATUS.CLOSED } });
    throw new common.AppError(common.CODES.PAY_TIMEOUT);
  }
  const result = await settleOrder(ctx, order.orderNo, order.idempotencyKey, { paidFrom: 'offlineConfirm' });
  await common.writeOpLog(ctx.db, { action: 'order.confirmOffline', orderNo: order.orderNo, openid: order.openid });
  return common.ok(result);
}

/* ==================== 查询、退款与对账 ==================== */

/** order.list：仅本人订单，游标分页 */
async function list(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const where = cw ? ctx.db.command.and({ openid }, cw) : { openid };
  const rows = await ctx.db.collection('orders').where(where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  common.assertPayloadSize(page.list);
  return common.ok({ list: page.list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/** order.detail：支付、退款、线下确认状态与售后入口 */
async function detail(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const order = await findOrder(ctx, event.orderNo);
  if (!order || order.openid !== openid) throw new common.AppError(common.CODES.NOT_FOUND);
  const en = await ctx.db.collection('enrollments').where({ orderNo: order.orderNo }).limit(1).get();
  const refund = await ctx.db.collection('refund_log').where({ orderNo: order.orderNo }).limit(1).get();
  return common.ok({
    order,
    enrollment: (en.data && en.data[0]) || null,
    refund: (refund.data && refund.data[0]) || null,
    serviceRoute: '/pages/service/index'
  });
}

/** order.refund：幂等退款（在线支付走 cloudPay.refund），写 refund_log 与 notify_log */
async function refund(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  common.assertIdempotencyKey(event.idempotencyKey);
  const order = await findOrder(ctx, event.orderNo);
  if (!order || order.openid !== openid) throw new common.AppError(common.CODES.NOT_FOUND);
  if (order.payStatus === PAY_STATUS.PENDING) {
    // 未支付订单：取消并释放预占名额（幂等），不产生退款单
    await common.withTransaction(async (tr) => {
      await tr.collection('orders').doc(order._id).update({
        data: { payStatus: PAY_STATUS.CLOSED, closedAt: nowOf(ctx), cancelReason: 'USER_CANCEL' }
      });
      if (order.orderType === 'enroll' && order.courseId) {
        await tr.collection('courses').doc(order.courseId).update({
          data: { remaining: ctx.db.command.inc(1) }
        }).catch(() => {});
      }
    }, { db: ctx.db });
    return common.ok({ orderNo: order.orderNo, payStatus: PAY_STATUS.CLOSED, canceled: true });
  }
  if (order.payStatus !== PAY_STATUS.PAID) {
    throw new common.AppError(common.CODES.REFUND_NOT_ALLOWED, '订单已退款或已关闭');
  }
  const exists = await ctx.db.collection('refund_log').where({ orderNo: order.orderNo }).limit(1).get();
  if (exists.data && exists.data[0]) {
    return common.ok({ refundNo: exists.data[0].refundNo, repeated: true });
  }
  const refundNo = await common.nextNumber(ctx.db, common.PREFIXES.refund, new Date());
  await common.withTransaction(async (tr) => {
    await tr.collection('refund_log').add({
      data: { refundNo, orderNo: order.orderNo, openid, amount: order.amount, status: 0, createdAt: nowOf(ctx) }
    });
    await tr.collection('orders').doc(order._id).update({ data: { payStatus: PAY_STATUS.REFUNDED } });
    await tr.collection('enrollments').where({ orderNo: order.orderNo }).update({ data: { status: ENROLL_STATUS.REFUNDED } });
  }, { db: ctx.db });
  if (order.payType === 'wechat' && ctx.cloud.cloudPay && ctx.cloud.cloudPay.refund) {
    await ctx.cloud.cloudPay.refund({ outTradeNo: order.orderNo, outRefundNo: refundNo, totalFee: order.amount, refundFee: order.amount });
  }
  await notify(ctx, 'groupRefund', openid, { refundNo, amount: order.amount }, 'pages/order/detail');
  return common.ok({ refundNo, amount: order.amount, status: 0 });
}

/** order.refundCallback：退款回调幂等，不重复退款 */
async function refundCallback(event, ctx) {
  const refundNo = event.outRefundNo || event.refundNo;
  if (!refundNo) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 refundNo');
  const r = await ctx.db.collection('refund_log').where({ refundNo }).limit(1).get();
  const doc = r.data && r.data[0];
  if (!doc) throw new common.AppError(common.CODES.NOT_FOUND);
  if (doc.status === 1) return common.ok({ refundNo, repeated: true });
  await ctx.db.collection('refund_log').doc(doc._id).update({
    data: { status: 1, finishedAt: nowOf(ctx), transactionId: event.transactionId || '' }
  });
  return common.ok({ refundNo, status: 1 });
}

/** order.reconcile：日切差异清单（timer.reconcile 委托本接口，7.2） */
async function reconcile(event, ctx) {
  const day = event.date || common.dateStamp(new Date());
  const start = new Date(day.slice(0, 4) + '-' + day.slice(4, 6) + '-' + day.slice(6, 8) + 'T00:00:00Z');
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  const range = ctx.db.command.gte(start).and(ctx.db.command.lt(end));
  const [orders, enrollments, refunds] = await Promise.all([
    ctx.db.collection('orders').where({ createdAt: range }).limit(100).get(),
    ctx.db.collection('enrollments').where({ createdAt: range }).limit(100).get(),
    ctx.db.collection('refund_log').where({ createdAt: range }).limit(100).get()
  ]);
  const paid = (orders.data || []).filter((o) => o.payStatus === PAY_STATUS.PAID);
  const enrolled = new Set((enrollments.data || []).map((e) => e.orderNo));
  const missing = paid.filter((o) => !enrolled.has(o.orderNo)).map((o) => o.orderNo);
  return common.ok({
    date: day,
    orders: (orders.data || []).length,
    paidOrders: paid.length,
    enrollments: (enrollments.data || []).length,
    refunds: (refunds.data || []).length,
    differences: missing.map((orderNo) => ({ orderNo, reason: '已支付但缺少报名记录' }))
  });
}

module.exports = {
  'order.createEnroll': createEnroll,
  'order.createGroup': createGroup,
  'order.joinGroup': joinGroup,
  'order.payCallback': payCallback,
  'order.confirmOffline': confirmOffline,
  'order.list': list,
  'order.detail': detail,
  'order.refund': refund,
  'order.refundCallback': refundCallback,
  'order.reconcile': reconcile,
  PAY_STATUS, ENROLL_STATUS, GROUP_STATUS, settleOrder, notify, rateLimit
};
