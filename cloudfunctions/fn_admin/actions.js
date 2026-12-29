/**
 * fn_admin 鉴权底座 + 弹窗唯一生效事务（S1.7、S1.8、表 7-2、DG-05、Q-12、D-16/D-17、A-09、AC-T02/T08）
 * Web SDK 匿名登录仅获得云函数调用资格，运营 token 与角色一律在云函数内校验。
 * 7.2：admin.confirmOffline 只做鉴权 + 写 op_logs，状态迁移委托 order.confirmOffline。
 */
const crypto = require('crypto');
const common = require('./common');

// OP-09 仅内容数据字段；以下字段一律拒绝（D-16、表 6-6a）
const FORBIDDEN_POPUP_FIELDS = ['page', 'jumpUrl', 'triggerTiming', 'frequency', 'helperOpenid', 'reward', 'inviter'];
const POPUP_CONTENT_FIELDS = ['courseId', 'title', 'titleImage', 'meta', 'rule', 'note', 'startTime', 'endTime'];
const POPUP_STATUS = { DRAFT: 0, PENDING: 1, ACTIVE: 2, OFFLINE: 3, ENDED: 4 };

function operator(event, roles) {
  return common.assertAdmin(event, roles || [common.ROLES.OPS, common.ROLES.ADMIN], process.env);
}

const UPLOAD_DIRS = ['courses', 'popup'];
const UPLOAD_MIME_EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_IMAGE_BYTES = 256 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** PG 云存储要求 cloudPath 第一段为已创建的 Bucket 名；默认 default/courses/... */
function storageBucket() {
  return (process.env.MPS_STORAGE_BUCKET || 'default').replace(/^\/+|\/+$/g, '');
}

/** 校验图片文件头与声明格式一致，避免非图片内容冒充上传 */
function isImageBuffer(buf, ext) {
  if (ext === 'jpg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'png') return buf.length >= 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'webp') return buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

/** admin.uploadImage：管理端压缩后的图片经云函数上传云存储，服务端强校验 ≤256KB */
async function uploadImage(event, ctx) {
  const who = operator(event);
  if (!UPLOAD_DIRS.includes(event.dir)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '上传目录不合法');
  }
  const mime = String(event.mime || 'image/jpeg').split(';')[0].trim().toLowerCase();
  const ext = UPLOAD_MIME_EXT[mime];
  if (!ext) throw new common.AppError(common.CODES.INVALID_PARAM, '仅支持 JPG / PNG / WebP 图片');
  const data = typeof event.data === 'string' ? event.data.replace(/\s+/g, '') : '';
  if (!data || data.length % 4 !== 0 || !BASE64_RE.test(data)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '图片数据不合法');
  }
  const buffer = Buffer.from(data, 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '单张图片不得超过 256KB');
  }
  if (!isImageBuffer(buffer, ext)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '图片内容与格式不一致');
  }
  const cloudPath = storageBucket() + '/' + event.dir + '/' + common.dateStamp(new Date()) + '-' +
    crypto.randomBytes(8).toString('hex') + '.' + ext;
  let res;
  try {
    res = await ctx.cloud.uploadFile({ cloudPath, fileContent: buffer });
  } catch (err) {
    const code = String((err && (err.code || err.errCode)) || '');
    const msg = String((err && (err.message || err.errMsg)) || '');
    console.error('[admin.uploadImage] cloud.uploadFile 失败:', JSON.stringify({
      dir: event.dir, cloudPath, size: buffer.length, code, errCode: err && err.errCode,
      message: msg, statusCode: err && err.statusCode
    }));
    if (/PERMISSION_DENIED|Access Denied|STORAGE_PERMISSION_DENIED|-503001/i.test(code + ' ' + msg)) {
      throw new common.AppError(common.CODES.NO_PERMISSION, '云存储无写入权限');
    }
    throw err;
  }
  const fileID = res && res.fileID;
  if (!fileID || !String(fileID).startsWith('cloud://')) {
    console.error('[admin.uploadImage] cloud.uploadFile 未返回合法 fileID:', JSON.stringify({
      dir: event.dir, cloudPath, size: buffer.length, res
    }));
    throw new Error('云存储上传未返回合法 fileID');
  }
  try {
    await common.writeOpLog(ctx.db, {
      action: 'admin.uploadImage', operator: who.account, dir: event.dir, size: buffer.length
    });
  } catch (err) {
    console.error('[admin.uploadImage] 写 op_logs 失败:', err && (err.message || err.errMsg));
  }
  return common.ok({ fileID, size: buffer.length, cloudPath });
}

function assertContentOnly(event) {
  for (const field of FORBIDDEN_POPUP_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(event, field)) {
      throw new common.AppError(common.CODES.INVALID_PARAM, '弹窗配置不接受字段 ' + field);
    }
  }
  const data = {};
  for (const field of POPUP_CONTENT_FIELDS) {
    if (event[field] !== undefined) data[field] = event[field];
  }
  return data;
}

/** admin.login：凭据换 token 与角色；失败统一提示，不泄露账号枚举（FR-M6-01） */
async function login(event, ctx) {
  const { account, password } = event;
  if (!account || !password) throw new common.AppError(common.CODES.NO_PERMISSION);
  const res = await ctx.db.collection('op_admins').where({ account }).limit(1).get();
  const admin = res.data && res.data[0];
  if (!admin || admin.status !== 1 || !common.verifyPassword(password, admin.passwordHash, process.env)) {
    await common.writeOpLog(ctx.db, { action: 'admin.login', result: 'FAILED', account: String(account) });
    throw new common.AppError(common.CODES.NO_PERMISSION);
  }
  const issued = common.issueToken(admin.account, admin.role, process.env);
  await common.writeOpLog(ctx.db, { action: 'admin.login', result: 'OK', account: admin.account, role: admin.role });
  return common.ok({ token: issued.token, exp: issued.exp, role: issued.role, accountMasked: issued.accountMasked });
}

/** admin.popupUpsert：仅保存内容数据，提交后进入检测与人工复核（status 0/1） */
async function popupUpsert(event, ctx) {
  const who = operator(event);
  const content = assertContentOnly(event);
  assertTitleImage(content.titleImage, event.titleImageSize);
  const now = new Date();
  let configId = event.configId;
  if (configId) {
    await ctx.db.collection('popup_config').doc(configId).update({
      data: Object.assign({}, content, { status: POPUP_STATUS.DRAFT, activeKey: 'draft-' + configId, updatedAt: now })
    });
  } else {
    configId = 'POPUP' + common.dateStamp(now) + common.pad4(Math.floor(Math.random() * 9999) + 1);
    await ctx.db.collection('popup_config').add({
      data: Object.assign({ configId, status: POPUP_STATUS.DRAFT, activeKey: 'draft-' + configId, createdAt: now, updatedAt: now }, content)
    });
  }
  await ctx.db.collection('content_audit').add({
    data: { targetType: 'popup', targetId: configId, status: 0, checkType: 'upsert', reviewerMasked: who.accountMasked, createdAt: now }
  });
  const checks = await auditPopupContent(ctx, configId, content, event);
  await common.writeOpLog(ctx.db, { action: 'admin.popupUpsert', operator: who.account, configId });
  return common.ok({ configId, status: POPUP_STATUS.DRAFT, checks });
}

/** 弹窗文本与标题图逐项内容安全检测，确保人工复核链路对标题图同样生效 */
async function auditPopupContent(ctx, configId, content, event) {
  const token = common.tokenFrom(event);
  const checks = [];
  if (content.title) checks.push({ action: 'content.checkText', text: content.title });
  if (content.rule) checks.push({ action: 'content.checkText', text: content.rule });
  if (content.titleImage) checks.push({ action: 'content.checkImage', fileID: content.titleImage });
  const results = [];
  for (const c of checks) {
    const r = await ctx.cloud.callFunction({
      name: 'fn_content',
      data: { action: c.action, targetType: 'popup', targetId: configId, token, text: c.text, fileID: c.fileID }
    });
    results.push({ action: c.action, status: (r && r.result && r.result.data && r.result.data.status) ?? 0 });
  }
  return results;
}

/** admin.popupList：游标分页，不出包超过 16M（8.1） */
async function popupList(event, ctx) {
  operator(event);
  const rows = await ctx.db.collection('popup_config').orderBy('createdAt', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  common.assertPayloadSize(page.list);
  return common.ok({ list: page.list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/**
 * admin.popupPublish：唯一生效事务（6.4、A-09、AC-T08）
 * 检测 + 人工复核通过、绑定课程已发布；旧生效置 3 并清空 activeKey，新配置置 2 并写 'active'。
 * popup_config.activeKey 稀疏唯一索引保证并发下仅一条生效。
 */
async function popupPublish(event, ctx) {
  const who = operator(event);
  const configId = event.configId;
  common.assertIdempotencyKey(event.idempotencyKey || event.configId);
  if (!configId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 configId');

  const audit = await ctx.db.collection('content_audit').where({
    targetType: 'popup', targetId: configId, status: 3
  }).limit(1).get();
  if (!audit.data || !audit.data[0]) throw new common.AppError(common.CODES.CONTENT_REJECTED, '需检测与人工复核双通过');
  const cfg = await ctx.db.collection('popup_config').doc(configId).get().catch(() => null);
  if (!cfg || !cfg.data) throw new common.AppError(common.CODES.NOT_FOUND);
  const course = await ctx.db.collection('courses').doc(cfg.data.courseId).get().catch(() => null);
  if (!course || !course.data || course.data.status !== 2) {
    throw new common.AppError(common.CODES.COURSE_OFFLINE);
  }

  // PG 文档事务内 where().get() 不可靠，先在事务外查出旧生效文档 _id，事务内按 _id 清空
  const current = await ctx.db.collection('popup_config')
    .where({ activeKey: 'active', status: POPUP_STATUS.ACTIVE }).get();
  // PG 文档事务内按 _id 更新不生效，先在事务外清空旧生效，避免 activeKey 唯一索引冲突
  const now = new Date();
  for (const doc of current.data || []) {
    if (doc._id === configId) continue;
    await ctx.db.collection('popup_config').doc(doc._id)
      .update({ data: { status: POPUP_STATUS.OFFLINE, activeKey: 'offline-' + doc._id, offlineAt: now } });
  }

  await common.withTransaction(async (transaction) => {
    await transaction.collection('popup_config').doc(configId)
      .update({ data: { status: POPUP_STATUS.ACTIVE, activeKey: 'active', publishedAt: now } });
    await transaction.collection('content_audit').add({
      data: { targetType: 'popup', targetId: configId, status: 3, checkType: 'publish', reviewerMasked: who.accountMasked, createdAt: now }
    });
    await transaction.collection('op_logs')
      .add({ data: common.safeLogFields(Object.assign({ action: 'admin.popupPublish', createdAt: now, operator: who.account }, {})) });
  }, { db: ctx.db });

  return common.ok({ configId, status: POPUP_STATUS.ACTIVE, activeKey: 'active' });
}

/** admin.popupOffline：下架并清空 activeKey，课程下架联动同样结果（S2.2） */
async function popupOffline(event, ctx) {
  const who = operator(event);
  if (!event.configId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 configId');
  await ctx.db.collection('popup_config').doc(event.configId).update({
    data: { status: POPUP_STATUS.OFFLINE, activeKey: 'offline-' + event.configId, offlineAt: new Date() }
  });
  await common.writeOpLog(ctx.db, { action: 'admin.popupOffline', operator: who.account, configId: event.configId });
  return common.ok({ configId: event.configId, status: POPUP_STATUS.OFFLINE });
}

/* ============ S2.2 / S2.4：课程配置与发布链路（FR-M6-02、FR-M1-01/03、D-04、A-02） ============ */
const COURSE_FIELDS = [
  'title', 'titleImage', 'titleImageSize', 'images', 'category', 'introduction', 'schedule',
  'enrollPrice', 'groupPrice', 'groupEnabled', 'groupSize', 'durationHours',
  'publicJoinEnabled', 'offlinePayEnabled', 'remaining', 'startTime', 'endTime'
];
const MAX_LONG_IMAGES = 6;

/** 横向标题图 ≤256KB 与真实 fileID 校验（与内容长图一致） */
function assertTitleImage(titleImage, size) {
  if (!titleImage) return;
  const fileID = typeof titleImage === 'object' ? titleImage.fileID : titleImage;
  const bytes = Number(size !== undefined ? size :
    (typeof titleImage === 'object' ? (titleImage.size || titleImage.sizeBytes) : 0));
  if (bytes > MAX_IMAGE_BYTES) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '横向标题图超过 256KB');
  }
  if (fileID && (!/^cloud:\/\//.test(String(fileID)) || /PLACEHOLDER\//i.test(String(fileID)))) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '横向标题图 fileID 不合法');
  }
}

/** 服务端强校验团课参数与图片（A-02、Q-19、IX-14）；客户端不得自报金额与规则 */
function validateCourse(input) {
  const data = {};
  for (const field of COURSE_FIELDS) if (input[field] !== undefined) data[field] = input[field];
  if (data.title !== undefined && (!data.title || typeof data.title !== 'string')) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '课程名称不合法');
  }
  if (data.enrollPrice !== undefined && !(Number(data.enrollPrice) > 0)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '报名价须大于 0（单位：分）');
  }
  if (data.groupPrice !== undefined) {
    if (!(Number(data.groupPrice) > 0) || Number(data.enrollPrice) && Number(data.groupPrice) >= Number(data.enrollPrice)) {
      throw new common.AppError(common.CODES.INVALID_PARAM, '团购价须 >0 且小于报名价');
    }
  }
  if (data.groupSize !== undefined && (!(Number(data.groupSize) >= 2))) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '成团人数 ≥2');
  }
  if (data.durationHours !== undefined && (!(Number(data.durationHours) > 0))) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '有效时长须 >0');
  }
  if (data.publicJoinEnabled === true && data.groupEnabled !== true) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '仅开启团课的课程可公开参团');
  }
  assertTitleImage(data.titleImage, data.titleImageSize);
  if (data.images !== undefined) {
    const images = Array.isArray(data.images) ? data.images : [];
    if (images.length > MAX_LONG_IMAGES) {
      throw new common.AppError(common.CODES.INVALID_PARAM, '内容长图最多 6 张');
    }
    for (const img of images) {
      const size = typeof img === 'object' ? Number(img.size || img.sizeBytes) : 0;
      const fileID = typeof img === 'object' ? img.fileID : img;
      if (size > MAX_IMAGE_BYTES) {
        throw new common.AppError(common.CODES.INVALID_PARAM, '单张内容长图超过 256KB');
      }
      if (fileID && /PLACEHOLDER\//i.test(String(fileID))) {
        throw new common.AppError(common.CODES.INVALID_PARAM, '内容长图 fileID 不合法');
      }
    }
  }
  return data;
}

/** 逐张内容安全检测 + 留痕（S2.2、D-04、A-06）；复用 fn_content，不写第二套检测逻辑 */
async function auditCourseContent(ctx, courseId, data, event) {
  const token = common.tokenFrom(event);
  const checks = [];
  if (data.title) {
    checks.push({ action: 'content.checkText', text: data.title, checkType: 'text' });
  }
  if (data.titleImage) {
    checks.push({ action: 'content.checkImage', fileID: typeof data.titleImage === 'object' ? data.titleImage.fileID : data.titleImage, checkType: 'titleImage' });
  }
  for (const img of Array.isArray(data.images) ? data.images : []) {
    checks.push({ action: 'content.checkImage', fileID: typeof img === 'object' ? img.fileID : img, checkType: 'longImage' });
  }
  const results = [];
  for (const c of checks) {
    const r = await ctx.cloud.callFunction({
      name: 'fn_content',
      data: { action: c.action, targetType: 'course', targetId: courseId, token, text: c.text, fileID: c.fileID }
    });
    results.push({ checkType: c.checkType, status: (r && r.result && r.result.data && r.result.data.status) ?? 0 });
  }
  return results;
}

/** admin.courseUpsert：保存草稿并进入检测与人工复核（status 0/1） */
async function courseUpsert(event, ctx) {
  const who = operator(event);
  const data = validateCourse(event);
  const now = new Date();
  let courseId = event.courseId;
  if (courseId) {
    await ctx.db.collection('courses').doc(courseId).update({
      data: Object.assign({}, data, { status: 0, updatedAt: now })
    });
  } else {
    const added = await ctx.db.collection('courses').add({
      data: Object.assign({
        status: 0, groupEnabled: false, groupSize: 2, durationHours: 48,
        publicJoinEnabled: false, offlinePayEnabled: false,
        createdAt: now, updatedAt: now
      }, data)
    });
    courseId = added._id;
  }
  const checks = await auditCourseContent(ctx, courseId, data, event);
  await common.writeOpLog(ctx.db, { action: 'admin.courseUpsert', operator: who.account, courseId });
  return common.ok({ courseId, status: 0, checks });
}

/** admin.courseList：游标分页，供 OP-02 课程列表与 OP-04 审核工作台使用 */
async function courseList(event, ctx) {
  operator(event);
  const where = {};
  if (event.status !== undefined) where.status = Number(event.status);
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const query = ctx.db.collection('courses')
    .where(cw ? ctx.db.command.and(where, cw) : where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1);
  const rows = await query.get();
  const page = common.paginate(rows.data, event.limit);
  common.assertPayloadSize(page.list);
  return common.ok({ list: page.list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/* ============ S3.6 / S4.1：订单团课管理与基础看板（FR-M6-04/05、FR-M2-03、Q-10） ============ */

/** admin.orderList：报名与团订单查询；线下收款确认走 admin.confirmOffline，禁止后台补位凑人数 */
async function orderList(event, ctx) {
  operator(event);
  const where = {};
  if (event.payStatus !== undefined) where.payStatus = Number(event.payStatus);
  if (event.orderNo) where.orderNo = event.orderNo;
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const rows = await ctx.db.collection('orders')
    .where(cw ? ctx.db.command.and(where, cw) : where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  // 管理端不下发明文 openid（Q-09）
  const list = page.list.map((o) => Object.assign({}, o, { openid: undefined, openidMasked: common.maskOpenid(o.openid) }));
  common.assertPayloadSize(list);
  return common.ok({ list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

/** admin.groupList：团实例与团课记录查询；不提供后台补位凑人数入口 */
async function groupList(event, ctx) {
  operator(event);
  const collection = event.records ? 'group_records' : 'pg_groups';
  const where = {};
  if (event.status !== undefined) where.status = Number(event.status);
  if (event.groupId) where.groupId = event.groupId;
  const cursor = common.decodeCursor(event.cursor);
  const cw = common.cursorWhere(cursor, ctx.db);
  const rows = await ctx.db.collection(collection)
    .where(cw ? ctx.db.command.and(where, cw) : where)
    .orderBy('createdAt', 'desc').orderBy('_id', 'desc')
    .limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  const list = page.list.map((g) => Object.assign({}, g, {
    leaderOpenid: undefined, leaderMasked: common.maskOpenid(g.leaderOpenid)
  }));
  common.assertPayloadSize(list);
  return common.ok({ list, nextCursor: page.nextCursor, hasMore: page.hasMore, collection });
}

/** admin.dashboard：手动刷新 + 服务端实时统计，人数/金额/名额/达标时间绝不缓存（Q-10、FR-M6-05） */
async function dashboard(event, ctx) {
  operator(event);
  const count = async (name, where) => {
    const r = await ctx.db.collection(name).where(where || {}).count();
    return r.total || 0;
  };
  const [enrollOrders, groupOrders, formedGroups, groupStarted, refunds, rateHits, popupActions] = await Promise.all([
    count('orders', { orderType: 'enroll', payStatus: 1 }),
    count('orders', { orderType: 'group', payStatus: 1 }),
    count('pg_groups', { status: 1 }),
    count('pg_groups', {}),
    count('refund_log', {}),
    count('risk_log', { action: 'RATE_LIMITED' }),
    count('risk_log', { bizType: 'popup' })
  ]);
  // 报名数含团课订单；成团率分母为团课发起数
  const enrollCount = enrollOrders + groupOrders;
  const formRate = groupStarted > 0 ? Number((formedGroups / groupStarted).toFixed(4)) : 0;
  return common.ok({
    enrollCount, enrollOrders, groupOrders,
    formedGroups, groupStarted, formRate, refunds,
    rateLimitHits: rateHits,
    taskErrors: await count('op_logs', { result: 'FAILED' }),
    popup: { total: popupActions },
    refreshedAt: new Date().toISOString()
  });
}

/** admin.confirmOffline：7.2 双入口单一实现，委托 order.confirmOffline 同一事务与幂等逻辑 */
async function confirmOffline(event, ctx) {
  const who = operator(event);
  if (!event.orderNo || !event.idempotencyKey) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 orderNo / idempotencyKey');
  }
  await common.writeOpLog(ctx.db, { action: 'admin.confirmOffline', operator: who.account, orderNo: event.orderNo });
  const r = await ctx.cloud.callFunction({
    name: 'fn_order',
    data: { action: 'order.confirmOffline', orderNo: event.orderNo, idempotencyKey: event.idempotencyKey }
  });
  return (r && r.result) || common.fail(common.CODES.INTERNAL_ERROR);
}

module.exports = {
  'admin.login': login,
  'admin.uploadImage': uploadImage,
  'admin.popupUpsert': popupUpsert,
  'admin.popupList': popupList,
  'admin.popupPublish': popupPublish,
  'admin.popupOffline': popupOffline,
  'admin.confirmOffline': confirmOffline,
  'admin.courseUpsert': courseUpsert,
  'admin.courseList': courseList,
  'admin.orderList': orderList,
  'admin.groupList': groupList,
  'admin.dashboard': dashboard,
  FORBIDDEN_POPUP_FIELDS, POPUP_CONTENT_FIELDS, POPUP_STATUS, operator, assertContentOnly,
  COURSE_FIELDS, validateCourse, auditCourseContent, auditPopupContent, assertTitleImage, isImageBuffer
};
