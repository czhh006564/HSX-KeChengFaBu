/**
 * fn_group 团课查询与成团记录（S3.2、表 7-2、FR-M3-04/06/08、Q-14、Q-18、D-19、S-05、DG-04/Q-04）
 * 成员统一「姓氏 + **」，上限 20 人、超出「等 N 人」，剩余时间由服务端返回（D-01）。
 */
const common = require('./common');

const GROUP_STATUS = { OPEN: 0, FORMED: 1, FAILED: 2 };

function remainingSeconds(group) {
  if (!group.expireAt) return 0;
  return Math.max(0, Math.floor((new Date(group.expireAt).getTime() - Date.now()) / 1000));
}

/** 团详情快照：端侧只展示，按钮可用/禁用由服务端快照驱动（5.6、D-01） */
function snapshot(group, course, isMember, isLeader) {
  const seconds = remainingSeconds(group);
  const openable = group.status === GROUP_STATUS.OPEN && seconds > 0 && course && course.status === 2;
  return {
    status: group.status,
    remainingSeconds: seconds,
    currentSize: Number(group.currentSize) || 0,
    groupSize: Number(group.groupSize) || 2,
    groupPrice: Number(group.groupPrice) || 0,
    enrollPrice: Number(group.enrollPrice) || 0,
    durationHours: Number(group.durationHours) || 48,
    publicJoinEnabled: !!group.publicJoinEnabled,
    offlinePayEnabled: !!(course && course.offlinePayEnabled),
    isMember: !!isMember,
    isLeader: !!isLeader,
    joinEnabled: !!(openable && !isMember && Number(group.currentSize) < Number(group.groupSize)),
    disableReason: !openable ? '团已结束或课程已下架' : (isMember ? '你已参与该团' : ''),
    serverNow: new Date().toISOString()
  };
}

/** group.detail：成员脱敏、上限 20 人、服务端剩余时间（Q-14、Q-18） */
async function detail(event, ctx) {
  const openid = common.getOptionalOpenid(ctx.cloud, event);
  if (!event.groupId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 groupId');
  const g = await ctx.db.collection('pg_groups').doc(event.groupId).get().catch(() => null);
  const group = g && g.data;
  if (!group) throw new common.AppError(common.CODES.NOT_FOUND);
  const members = await ctx.db.collection('group_members').where({ groupId: event.groupId }).limit(100).get();
  const rows = members.data || [];
  const names = rows.map((m) => m.nickname || m.name || '学员');
  const masked = common.maskMembers(names, 20);
  const isMember = !!openid && rows.some((m) => m.openid === openid);
  const isLeader = !!openid && group.leaderOpenid === openid;
  const course = await ctx.db.collection('courses').doc(group.courseId).get().catch(() => null);
  const c = course && course.data;
  return common.ok({
    groupId: event.groupId,
    courseId: group.courseId,
    title: c ? c.title : '',
    titleImage: c ? c.titleImage : '',
    members: masked.list,
    memberTotal: masked.total,
    memberExtraText: masked.extraText,
    schedule: c ? c.schedule : '',
    introduction: c ? c.introduction : '',
    // Q-04 / DG-04：成团后开课内容复用 pages/course/detail 的「课程内容 / 上课安排」区域
    contentRoute: c ? '/pages/course/detail?courseId=' + c._id : '',
    snapshot: snapshot(group, c, isMember, isLeader)
  });
}

/** group.myList：本人发起与参与的团，游标分页 */
async function myList(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const memberRows = await ctx.db.collection('group_members').where({ openid }).limit(100).get();
  const ids = (memberRows.data || []).map((m) => m.groupId).filter(Boolean);
  const leaderRows = await ctx.db.collection('pg_groups').where({ leaderOpenid: openid }).limit(100).get();
  for (const g of leaderRows.data || []) if (!ids.includes(g._id)) ids.push(g._id);
  if (!ids.length) return common.ok({ list: [], nextCursor: '', hasMore: false });
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const where = cw
    ? ctx.db.command.and({ _id: ctx.db.command.in(ids) }, cw)
    : { _id: ctx.db.command.in(ids) };
  const rows = await ctx.db.collection('pg_groups').where(where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  const list = page.list.map((g) => Object.assign({}, g, {
    remainingSeconds: remainingSeconds(g), leaderOpenid: undefined, leaderMasked: common.maskOpenid(g.leaderOpenid)
  }));
  common.assertPayloadSize(list);
  return common.ok({ list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/** group.records：团课记录（成团后展示，FR-M3-04/06） */
async function records(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const members = await ctx.db.collection('group_members').where({ openid }).limit(100).get();
  const ids = (members.data || []).map((m) => m.groupId).filter(Boolean);
  if (!ids.length) return common.ok({ list: [], nextCursor: '', hasMore: false });
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const where = cw
    ? ctx.db.command.and({ groupId: ctx.db.command.in(ids) }, cw)
    : { groupId: ctx.db.command.in(ids) };
  const rows = await ctx.db.collection('group_records').where(where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  const list = page.list.map((r) => Object.assign({}, r, {
    contentRoute: '/pages/course/detail?courseId=' + r.courseId
  }));
  common.assertPayloadSize(list);
  return common.ok({ list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/**
 * group.publicList：待成团、未过期、课程在售、publicJoinEnabled=true；
 * 按剩余时间（expireAt）升序游标分页（FR-M3-08、D-19、S-05）。
 */
async function publicList(event, ctx) {
  common.getOptionalOpenid(ctx.cloud, event);
  const cursor = common.decodeCursor(event.cursor);
  const where = {
    status: GROUP_STATUS.OPEN,
    publicJoinEnabled: true,
    expireAt: ctx.db.command.gt(new Date())
  };
  const rows = await ctx.db.collection('pg_groups').where(where)
    .orderBy('expireAt', 'asc').orderBy('_id', 'asc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  // 课程在售由服务端逐一核验后过滤；不下发成员个人标识
  const courseIds = [...new Set((rows.data || []).map((g) => g.courseId))];
  const courses = await ctx.db.collection('courses').where({ _id: ctx.db.command.in(courseIds) }).limit(100).get();
  const onSale = new Set((courses.data || []).filter((c) => c.status === 2).map((c) => c._id));
  const filtered = (rows.data || []).filter((g) => onSale.has(g.courseId));
  const page = common.paginate(filtered, event.limit);
  const list = page.list.map((g) => ({
    groupId: g._id, courseId: g.courseId,
    currentSize: g.currentSize, groupSize: g.groupSize,
    groupPrice: g.groupPrice, expireAt: g.expireAt,
    remainingSeconds: remainingSeconds(g),
    leaderOpenid: undefined, leaderMasked: common.maskOpenid(g.leaderOpenid)
  }));
  common.assertPayloadSize(list);
  return common.ok({ list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/** group.form：内部成团开课结果（表 7-2）；状态迁移实际由 order.settleOrder 事务完成 */
async function form(event, ctx) {
  if (!event.groupId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 groupId');
  const r = await ctx.db.collection('group_records').where({ groupId: event.groupId }).limit(1).get();
  const record = r.data && r.data[0];
  if (!record) return common.ok({ formed: false, groupId: event.groupId });
  return common.ok({
    formed: true, groupId: event.groupId, recordNo: record.recordNo,
    contentRoute: '/pages/course/detail?courseId=' + record.courseId
  });
}

module.exports = {
  'group.detail': detail,
  'group.myList': myList,
  'group.records': records,
  'group.publicList': publicList,
  'group.form': form,
  GROUP_STATUS, remainingSeconds, snapshot
};
