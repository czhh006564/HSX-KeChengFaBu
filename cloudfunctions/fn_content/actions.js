/**
 * fn_content 检测底座（S1.6、表 7-2、D-04、4.2、FR-M1-03、AC-T07）
 * content_audit.status 状态机：0 检测中 / 1 检测通过 / 2 检测驳回 / 3 复核通过 / 4 复核驳回。
 * 发布需「检测 + 人工复核」双通过；targetType 通用为 course 或 popup。
 */
const common = require('./common');

const AUDIT_STATUS = { CHECKING: 0, PASSED: 1, REJECTED: 2, REVIEW_PASSED: 3, REVIEW_REJECTED: 4 };
const TARGET_TYPES = ['course', 'popup'];

function assertTarget(event) {
  if (!TARGET_TYPES.includes(event.targetType) || !event.targetId) {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'targetType / targetId 不合法');
  }
  return { targetType: event.targetType, targetId: String(event.targetId) };
}

function operator(event, roles) {
  return common.assertAdmin(event, roles || [common.ROLES.OPS, common.ROLES.ADMIN], process.env);
}

async function addAudit(ctx, target, status, extra) {
  const now = new Date();
  const data = Object.assign({
    targetType: target.targetType,
    targetId: target.targetId,
    status,
    createdAt: now
  }, extra || {});
  const res = await ctx.db.collection('content_audit').add({ data });
  return { _id: res._id, status };
}

/**
 * 是否启用微信自动内容安全检测：
 * - 未配置账号级 AK/SK 或 MPS_AUTO_CONTENT_CHECK=0 时降级为仅人工复核
 * - 配置 AK/SK 后自动恢复微信 msgSecCheck / imgSecCheck，无需改代码
 */
function autoCheckEnabled(ctx) {
  if (process.env.MPS_AUTO_CONTENT_CHECK === '0') return false;
  const sec = ctx.openapi && ctx.openapi.security;
  return !!(sec && typeof sec.msgSecCheck === 'function' &&
    typeof sec.imgSecCheck === 'function' && typeof sec.mediaCheckAsync === 'function');
}

/** 降级记录：跳过机器检测，仍生成检测通过留痕，由人工复核把关 */
async function recordManualOnly(ctx, target, checkType, who) {
  const audit = await addAudit(ctx, target, AUDIT_STATUS.PASSED, {
    checkType, reviewerMasked: who.accountMasked, autoCheck: false,
    note: '未配置云调用密钥，跳过自动检测，由人工复核把关'
  });
  await common.writeOpLog(ctx.db, {
    action: 'content.autoCheckSkipped', targetType: target.targetType, targetId: target.targetId, checkType
  });
  return common.ok({ auditId: audit._id, status: audit.status, autoCheck: false });
}

/** content.checkText：security.msgSecCheck 云调用（config.json 已声明） */
async function checkText(event, ctx) {
  const who = operator(event);
  const target = assertTarget(event);
  const content = event.text || event.content;
  if (typeof content !== 'string' || !content) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '缺少待检测文本');
  }
  if (!autoCheckEnabled(ctx)) return recordManualOnly(ctx, target, 'text', who);
  const result = await ctx.openapi.security.msgSecCheck({
    content, version: 2, scene: 2, openid: common.getOptionalOpenid(ctx.cloud, event) || ''
  });
  const pass = !result || !result.result || result.result.suggest === 'pass';
  const audit = await addAudit(ctx, target, pass ? AUDIT_STATUS.PASSED : AUDIT_STATUS.REJECTED, {
    checkType: 'text', reviewerMasked: who.accountMasked
  });
  return common.ok({ auditId: audit._id, status: audit.status, autoCheck: true });
}

/** content.checkImage：imgSecCheck / mediaCheckAsync，异步结果由 checkCallback 承接 */
async function checkImage(event, ctx) {
  const who = operator(event);
  const target = assertTarget(event);
  if (!event.fileID) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 fileID');
  if (!autoCheckEnabled(ctx)) return recordManualOnly(ctx, target, 'image', who);
  if (event.async) {
    const r = await ctx.openapi.security.mediaCheckAsync({
      media_url: event.fileID, media_type: 2, version: 2, scene: 2
    });
    const audit = await addAudit(ctx, target, AUDIT_STATUS.CHECKING, {
      checkType: 'image', traceId: r.trace_id || r.traceId || '', reviewerMasked: who.accountMasked
    });
    return common.ok({ auditId: audit._id, status: AUDIT_STATUS.CHECKING, autoCheck: true });
  }
  const result = await ctx.openapi.security.imgSecCheck({ media: event.fileID });
  const audit = await addAudit(ctx, target, AUDIT_STATUS.PASSED, {
    checkType: 'image', reviewerMasked: who.accountMasked
  });
  return common.ok({ auditId: audit._id, status: audit.status, detail: result && result.errCode, autoCheck: true });
}

/** content.checkCallback：内容安全异步检测回调（S0.3 配置地址指向本接口） */
async function checkCallback(event, ctx) {
  const traceId = event.trace_id || event.traceId;
  if (!traceId) throw new common.AppError(common.CODES.INVALID_PARAM, '缺少 traceId');
  const res = await ctx.db.collection('content_audit').where({ traceId }).limit(1).get();
  const doc = res.data && res.data[0];
  if (!doc) throw new common.AppError(common.CODES.NOT_FOUND);
  const pass = !event.isrisky && !(event.result && event.result.suggest === 'risky');
  const status = pass ? AUDIT_STATUS.PASSED : AUDIT_STATUS.REJECTED;
  await ctx.db.collection('content_audit').doc(doc._id).update({ data: { status, callbackAt: new Date() } });
  await common.writeOpLog(ctx.db, { action: 'content.checkCallback', targetId: doc.targetId, status });
  return common.ok({ auditId: doc._id, status });
}

/**
 * content.review：人工复核（S2.2、4.2、D-04、A-06）
 * 检测结果 + 人工复核双通过才可发布；复核驳回写 status=4 并留痕。
 */
async function review(event, ctx) {
  const who = operator(event);
  const target = assertTarget(event);
  const passed = await ctx.db.collection('content_audit').where({
    targetType: target.targetType, targetId: target.targetId, status: AUDIT_STATUS.PASSED
  }).count();
  if ((passed.total || 0) === 0) throw new common.AppError(common.CODES.CONTENT_REJECTED, '尚无检测通过记录');
  const rejected = await ctx.db.collection('content_audit').where({
    targetType: target.targetType, targetId: target.targetId,
    status: ctx.db.command.in([AUDIT_STATUS.REJECTED, AUDIT_STATUS.REVIEW_REJECTED])
  }).count();
  const approved = event.approved === true && (rejected.total || 0) === 0;
  const status = approved ? AUDIT_STATUS.REVIEW_PASSED : AUDIT_STATUS.REVIEW_REJECTED;
  const audit = await addAudit(ctx, target, status, {
    checkType: 'manualReview', reviewerMasked: who.accountMasked, note: event.note || ''
  });
  await common.writeOpLog(ctx.db, { action: 'content.review', operator: who.account, targetId: target.targetId, status });
  return common.ok({ auditId: audit._id, status });
}

/** content.publish：检测 + 人工复核双通过才可发布；popup 委托 admin.popupPublish 单一实现 */
async function publish(event, ctx) {
  const who = operator(event);
  const target = assertTarget(event);
  const res = await ctx.db.collection('content_audit')
    .where({ targetType: target.targetType, targetId: target.targetId, status: AUDIT_STATUS.REVIEW_PASSED })
    .limit(1).get();
  if (!res.data || !res.data[0]) throw new common.AppError(common.CODES.CONTENT_REJECTED, '需先通过检测与人工复核');
  const rejected = await ctx.db.collection('content_audit').where({
    targetType: target.targetType, targetId: target.targetId,
    status: ctx.db.command.in([AUDIT_STATUS.REJECTED, AUDIT_STATUS.REVIEW_REJECTED])
  }).count();
  if ((rejected.total || 0) > 0) throw new common.AppError(common.CODES.CONTENT_REJECTED, '存在检测或复核驳回记录');

  if (target.targetType === 'popup') {
    // 唯一生效事务只在 fn_admin.admin.popupPublish 实现，避免状态迁移分叉（7.2）
    const r = await ctx.cloud.callFunction({
      name: 'fn_admin',
      data: { action: 'admin.popupPublish', configId: target.targetId, token: common.tokenFrom(event) }
    });
    return (r && r.result) || common.fail(common.CODES.INTERNAL_ERROR);
  }
  await ctx.db.collection('courses').doc(target.targetId).update({ data: { status: 2, publishedAt: new Date() } });
  await common.writeOpLog(ctx.db, { action: 'content.publish', operator: who.account, targetId: target.targetId });
  return common.ok({ targetType: 'course', targetId: target.targetId, status: 2 });
}

/** content.offline：课程下架联动 group_records.status=1 与 popup_config.status=3（S2.2 规则预置） */
async function offline(event, ctx) {
  const who = operator(event);
  const target = assertTarget(event);
  if (target.targetType === 'popup') {
    const r = await ctx.cloud.callFunction({
      name: 'fn_admin',
      data: { action: 'admin.popupOffline', configId: target.targetId, token: common.tokenFrom(event) }
    });
    return (r && r.result) || common.fail(common.CODES.INTERNAL_ERROR);
  }
  await ctx.db.collection('courses').doc(target.targetId).update({ data: { status: 3, offlineAt: new Date() } });
  await ctx.db.collection('group_records').where({ courseId: target.targetId }).update({ data: { status: 1 } });
  await ctx.db.collection('popup_config').where({ courseId: target.targetId, status: 2 })
    .update({ data: { status: 3 } });
  await addAudit(ctx, target, AUDIT_STATUS.REVIEW_REJECTED, { checkType: 'offline', reviewerMasked: who.accountMasked });
  await common.writeOpLog(ctx.db, { action: 'content.offline', operator: who.account, targetId: target.targetId });
  return common.ok({ targetType: 'course', targetId: target.targetId, status: 3 });
}

/** content.auditLog：仅管理员可见全链路留痕（Q-12、表 2-2） */
async function auditLog(event, ctx) {
  common.assertAdmin(event, [common.ROLES.ADMIN], process.env);
  const target = event.targetType ? assertTarget(event) : null;
  const where = target ? { targetType: target.targetType, targetId: target.targetId } : {};
  const cursor = common.decodeCursor(event.cursor);
  const query = ctx.db.collection('content_audit').where(where).orderBy('createdAt', 'desc');
  const rows = await query.limit(common.normalizeLimit(event.limit) + 1).get();
  const page = common.paginate(rows.data, event.limit);
  common.assertPayloadSize(page.list);
  return common.ok({ list: page.list, nextCursor: page.nextCursor, hasMore: page.hasMore });
}

module.exports = {
  'content.checkText': checkText,
  'content.checkImage': checkImage,
  'content.checkCallback': checkCallback,
  'content.review': review,
  'content.publish': publish,
  'content.offline': offline,
  'content.auditLog': auditLog,
  AUDIT_STATUS, TARGET_TYPES, autoCheckEnabled
};
