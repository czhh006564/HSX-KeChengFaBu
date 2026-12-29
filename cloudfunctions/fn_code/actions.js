/**
 * fn_code 接口实现（S1.5、表 7-2、D-13、Q-05、FR-M7-01、S-04、AC-F07）
 * scene 为 16 位随机字母数字、不可枚举、≤32 可见字符、不含中文；仅用于业务对象定位。
 */
const crypto = require('crypto');
const common = require('./common');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const SCENE_LENGTH = 16;
const SCENE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
// page 必须为已发布页面且不带参数（表 7-2 注释、7.3、D-13）
const PUBLISHED_PAGES = [
  'pages/index/index', 'pages/course/detail', 'pages/rule/disclosure',
  'pages/enroll/confirm', 'pages/order/result', 'pages/order/list', 'pages/order/detail',
  'pages/group/detail', 'pages/group/records', 'pages/group/list',
  'pages/user/index', 'pages/user/privacy', 'pages/user/delete',
  'pages/service/index', 'pages/code/landing'
];

function randomScene() {
  const bytes = crypto.randomBytes(SCENE_LENGTH);
  let out = '';
  for (let i = 0; i < SCENE_LENGTH; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return out;
}

function assertVisibleScene(scene) {
  if (typeof scene !== 'string' || !new RegExp('^[A-Za-z0-9]{1,' + 32 + '}$').test(scene) || /[\u4e00-\u9fa5]/.test(scene)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'scene 不合法');
  }
  return scene;
}

/** scene.create：用户 / 运营创建短码；归属由服务端写入，不接受客户端身份参数 */
async function sceneCreate(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  // S3.4：分享按 openid + 业务 + 时间窗限流并写 risk_log；异常时入口降级仅管理员可触发并告警
  if (event.share === true) {
    const r = await common.checkRateLimit(ctx.db, {
      openid, bizType: 'share', max: Number(process.env.MPS_SHARE_MAX) || 20, now: Date.now()
    });
    if (r.limited) {
      const admin = (() => {
        try { return common.assertAdmin(event, [common.ROLES.ADMIN], process.env); }
        catch (err) { return null; }
      })();
      if (!admin) {
        await common.writeOpLog(ctx.db, { action: 'share.degraded', openid, result: 'FAILED' });
        throw new common.AppError(common.CODES.RATE_LIMITED);
      }
      await common.writeOpLog(ctx.db, { action: 'share.adminOverride', openid, operator: admin.account });
    }
  }
  const { bizType, bizId } = event;
  if (!['course', 'group'].includes(bizType) || !bizId || typeof bizId !== 'string') {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'bizType / bizId 不合法');
  }
  const now = new Date();
  const doc = {
    scene: randomScene(),
    bizType,
    bizId,
    openid,
    createdAt: now,
    expireAt: new Date(now.getTime() + SCENE_TTL_MS),
    codeFileId: ''
  };
  await ctx.db.collection('scene_map').add({ data: doc });
  return common.ok({ scene: doc.scene, expireAt: doc.expireAt });
}

/** scene.resolve：归属与访客可见范围校验（访客可读，不依赖 openid） */
async function sceneResolve(event, ctx) {
  const scene = assertVisibleScene(event.scene);
  const openid = common.getOptionalOpenid(ctx.cloud, event);
  const res = await ctx.db.collection('scene_map').where({ scene }).limit(1).get();
  const doc = res.data && res.data[0];
  if (!doc) return common.ok({ valid: false, reason: 'NOT_FOUND' });
  if (doc.expireAt && new Date(doc.expireAt).getTime() < Date.now()) {
    return common.ok({ valid: false, reason: 'EXPIRED' });
  }

  if (doc.bizType === 'course') {
    const c = await ctx.db.collection('courses').doc(doc.bizId).get().catch(() => null);
    if (!c || !c.data || c.data.status !== 2) return common.ok({ valid: false, reason: 'COURSE_OFFLINE' });
    return common.ok({ valid: true, bizType: 'course', bizId: doc.bizId, status: c.data.status });
  }

  const g = await ctx.db.collection('pg_groups').doc(doc.bizId).get().catch(() => null);
  const group = g && g.data;
  if (!group || group.status !== 0 || (group.expireAt && new Date(group.expireAt).getTime() < Date.now())) {
    return common.ok({ valid: false, reason: 'GROUP_EXPIRED' });
  }
  const isOwner = !!openid && (group.leaderOpenid === openid || doc.openid === openid);
  let isMember = false;
  if (openid) {
    const m = await ctx.db.collection('group_members').where({ groupId: doc.bizId, openid }).count();
    isMember = (m.total || 0) > 0;
  }
  // 公开参团开关随课程快照到团实例（DG-08、A-11）
  if (!group.publicJoinEnabled && !isOwner && !isMember) {
    throw new common.AppError(common.CODES.NO_PERMISSION);
  }
  return common.ok({ valid: true, bizType: 'group', bizId: doc.bizId, status: group.status });
}

/** code.get：wxacode.getUnlimited 云调用，buffer 上传云存储后以 fileID 复用 */
async function codeGet(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const scene = assertVisibleScene(event.scene);
  const page = event.page;
  if (typeof page !== 'string' || !PUBLISHED_PAGES.includes(page) || page.includes('?')) {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'page 必须为已发布页面且不带参数');
  }
  const res = await ctx.db.collection('scene_map').where({ scene }).limit(1).get();
  const doc = res.data && res.data[0];
  if (!doc) throw new common.AppError(common.CODES.NOT_FOUND);
  if (doc.openid && doc.openid !== openid && doc.bizType !== 'course') {
    throw new common.AppError(common.CODES.NO_PERMISSION);
  }
  if (doc.codeFileId) return common.ok({ fileID: doc.codeFileId, scene, page });

  const wxacode = await ctx.openapi.wxacode.getUnlimited({
    scene, page, check_path: false, env_version: 'trial', width: 430
  });
  const buffer = wxacode && (wxacode.buffer || wxacode);
  if (!buffer) throw new common.AppError(common.CODES.INTERNAL_ERROR, '小程序码生成失败');
  const uploaded = await ctx.cloud.uploadFile({
    cloudPath: 'qrcode/' + scene + '.png',
    fileContent: buffer
  });
  await ctx.db.collection('scene_map').doc(doc._id).update({ data: { codeFileId: uploaded.fileID, page } });
  return common.ok({ fileID: uploaded.fileID, scene, page });
}

module.exports = {
  'scene.create': sceneCreate,
  'scene.resolve': sceneResolve,
  'code.get': codeGet,
  // 供 P-14 与 S0.5 最小版本核对
  PUBLISHED_PAGES, SCENE_LENGTH, randomScene, assertVisibleScene
};
