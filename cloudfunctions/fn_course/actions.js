/**
 * fn_course 接口实现（S2.1、S1.8、表 7-2、FR-M1-02/04/05、Q-19、IX-03、IX-12、IX-14、D-16/D-17、A-09）
 * 列表发布时间倒序、仅 status=2、仅返回 titleImage；详情标题图置顶 + 内容长图有序 +
 * 原价（删除线）/团购价快照 + 规则与客服入口；按钮可用/禁用由服务端快照驱动（D-01）。
 */
const common = require('./common');

const COURSE_STATUS = { DRAFT: 0, PENDING: 1, PUBLISHED: 2, OFFLINE: 3, ENDED: 4 };

// 客户端弹窗接口一律拒绝的字段（D-16、D-17、表 7-2 注释）
const FORBIDDEN_POPUP_FIELDS = [
  'page', 'jumpUrl', 'triggerTiming', 'frequency',
  'helperOpenid', 'reward', 'inviter', 'courseId', 'status'
];

function fenText(fen) {
  return (Number(fen) / 100).toFixed(2);
}

/** 服务端快照：端侧只展示，不推算金额、人数、时间、名额与状态（D-01、4.3、5.6） */
function actionSnapshot(course) {
  const now = Date.now();
  const ended = course.endTime && new Date(course.endTime).getTime() < now;
  const started = !course.startTime || new Date(course.startTime).getTime() <= now;
  const remaining = Number.isFinite(Number(course.remaining)) ? Math.max(0, Number(course.remaining)) : 0;
  let reason = '';
  if (course.status !== COURSE_STATUS.PUBLISHED) reason = '课程未发布或已下架';
  else if (ended) reason = '报名时段已结束';
  else if (!started) reason = '报名尚未开始';
  else if (remaining <= 0) reason = '名额已满，暂不可报名或发起团课（服务端快照）';
  return {
    enrollEnabled: !reason,
    disableReason: reason,
    remaining,
    groupEnabled: !!course.groupEnabled,
    offlinePayEnabled: !!course.offlinePayEnabled,
    publicJoinEnabled: !!course.publicJoinEnabled,
    enrollPrice: course.enrollPrice,
    groupPrice: course.groupPrice,
    groupSize: course.groupSize || 2,
    durationHours: course.durationHours || 48,
    endTime: course.endTime || null,
    serverNow: new Date().toISOString()
  };
}

/** course.list：仅 status=2、发布时间倒序、游标分页、列表仅返回 titleImage */
async function list(event, ctx) {
  common.getOptionalOpenid(ctx.cloud, event);
  const cursor = common.decodeCursor(event.cursor);
  const cursorCondition = common.cursorWhere(cursor, ctx.db);
  const where = cursorCondition
    ? ctx.db.command.and({ status: COURSE_STATUS.PUBLISHED }, cursorCondition)
    : { status: COURSE_STATUS.PUBLISHED };
  const query = ctx.db.collection('courses').where(where)
    .orderBy('publishedAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1);
  const rows = await query.get();
  const page = common.paginate(rows.data, event.limit);
  // 列表仅返回标题图，不下发内容长图（IX-14）
  const items = page.list.map((c) => ({
    courseId: c._id,
    title: c.title,
    titleImage: c.titleImage,
    category: c.category || '',
    enrollPrice: c.enrollPrice,
    groupPrice: c.groupEnabled ? c.groupPrice : null,
    groupEnabled: !!c.groupEnabled,
    publishedAt: c.publishedAt,
    createdAt: c.createdAt,
    _id: c._id
  }));
  common.assertPayloadSize(items);
  return common.ok({ list: items, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/** course.detail：课程详情与服务端快照 */
async function detail(event, ctx) {
  common.getOptionalOpenid(ctx.cloud, event);
  const id = event.courseId;
  if (!id || typeof id !== 'string') throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 courseId');
  const res = await ctx.db.collection('courses').doc(id).get().catch(() => null);
  const c = res && res.data;
  if (!c || c.status !== COURSE_STATUS.PUBLISHED) {
    throw new common.AppError(common.CODES.COURSE_OFFLINE);
  }
  const images = Array.isArray(c.images) ? c.images : [];
  return common.ok({
    courseId: c._id,
    title: c.title,
    titleImage: c.titleImage, // 详情页置于最上方第一项
    images: images, // 内容长图有序（≤6 张，按上传顺序）
    category: c.category || '',
    enrollPrice: c.enrollPrice,
    enrollPriceText: fenText(c.enrollPrice),
    groupPrice: c.groupPrice,
    groupPriceText: fenText(c.groupPrice),
    groupEnabled: !!c.groupEnabled,
    remaining: Number(c.remaining) || 0,
    schedule: c.schedule || '',
    introduction: c.introduction || '',
    startTime: c.startTime || null,
    endTime: c.endTime || null,
    rule: ruleText(c),
    offlinePayEnabled: !!c.offlinePayEnabled,
    publicJoinEnabled: !!c.publicJoinEnabled,
    snapshot: actionSnapshot(c)
  });
}

/** course.rule：规则全文 14px 不折叠（D-12、Q-01） */
async function rule(event, ctx) {
  common.getOptionalOpenid(ctx.cloud, event);
  if (!event.courseId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 courseId');
  const res = await ctx.db.collection('courses').doc(event.courseId).get().catch(() => null);
  if (!res || !res.data) throw new common.AppError(common.CODES.NOT_FOUND);
  return common.ok({ courseId: event.courseId, text: ruleText(res.data), serviceRoute: '/pages/service/index' });
}

function ruleText(c) {
  return [
    '报名价（原价）¥' + fenText(c.enrollPrice) + '；团购价（团课价）¥' + fenText(c.groupPrice) + '。',
    '成团人数 ' + (c.groupSize || 2) + ' 人（含团长），有效时长 ' + (c.durationHours || 48) + ' 小时。',
    '团长与团员各自按团课价支付；成团即开课并生成团课记录，到期未成团逐笔原路退款。',
    '线下缴费以机构确认收款为准，确认时限 48 小时；售后与投诉请通过客服与帮助中心提交。'
  ].join('\n');
}

/**
 * course.popup：允许访客调用且不依赖 openid；仅返回服务端唯一生效且已审核通过的
 * 弹窗内容与绑定课程价格/规则快照；无生效配置返回 data:null。
 */
async function popup(event, ctx) {
  common.getOptionalOpenid(ctx.cloud, event);
  for (const field of FORBIDDEN_POPUP_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(event, field) && field !== 'action') {
      throw new common.AppError(common.CODES.INVALID_PARAM, '不接受客户端字段 ' + field);
    }
  }
  const res = await ctx.db.collection('popup_config')
    .where({ activeKey: 'active', status: 2 }).limit(1).get();
  const cfg = res.data && res.data[0];
  if (!cfg) return common.ok(null);
  const now = Date.now();
  if ((cfg.startTime && new Date(cfg.startTime).getTime() > now) ||
      (cfg.endTime && new Date(cfg.endTime).getTime() < now)) {
    return common.ok(null);
  }
  const course = await ctx.db.collection('courses').doc(cfg.courseId).get().catch(() => null);
  if (!course || !course.data || course.data.status !== COURSE_STATUS.PUBLISHED) return common.ok(null);
  const c = course.data;
  const price = fenText(c.enrollPrice);

  // 仅内容数据字段 + 服务端价格/规则快照，绝不下发页面结构、跳转、触发时机或频次
  return common.ok({
    configId: cfg.configId || cfg._id,
    courseId: cfg.courseId,
    title: cfg.title || '',
    titleImage: cfg.titleImage || '',
    meta: cfg.meta || '',
    rule: cfg.rule || ruleText(c),
    note: cfg.note || '',
    priceInt: price.split('.')[0],
    priceDec: '.' + price.split('.')[1],
    groupPrice: fenText(c.groupPrice),
    enrollPrice: c.enrollPrice,
    groupSize: c.groupSize,
    durationHours: c.durationHours
  });
}

module.exports = {
  'course.list': list,
  'course.detail': detail,
  'course.rule': rule,
  'course.popup': popup,
  COURSE_STATUS, FORBIDDEN_POPUP_FIELDS, actionSnapshot, ruleText
};
