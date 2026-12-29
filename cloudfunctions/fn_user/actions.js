/**
 * fn_user 接口实现（S1.4、表 7-2、FR-M4-01~04、D-10、D-18、Q-17、A-10、AC-F09、AC-T09）
 * 身份一律取 getWXContext().OPENID；不接受客户端 openid 与明文手机号。
 */
const common = require('./common');

const GUIDE_VERSION = 'v1.3';
// 指引 v1.3 逐项用途声明，与 privacy_consent.purposes 同步（Q-17）
const PURPOSES = [
  { item: 'phoneNumber', purpose: '交易前身份核验与报名、团课订单联系' },
  { item: 'nickname', purpose: '团成员脱敏展示与我的页面资料' },
  { item: 'avatar', purpose: '我的页面资料展示' },
  { item: 'subscribeMessage', purpose: '报名成功、开团、参团、成团开课、未成团退款通知' }
];

function userColl(ctx) {
  return ctx.db.collection('users');
}

async function findUser(ctx, openid) {
  const res = await userColl(ctx).where({ _openid: openid }).limit(1).get();
  return res.data && res.data[0];
}

function publicProfile(user) {
  if (!user) return null;
  return {
    nickname: user.nickname || '',
    avatar: user.avatar || '',
    phoneMasked: user.phoneMasked || ''
  };
}

async function privacyState(ctx, openid) {
  const res = await ctx.db.collection('privacy_consent').where({ _openid: openid }).limit(1).get();
  const doc = res.data && res.data[0];
  return { guideVersion: doc ? doc.guideVersion : '', authorized: !!(doc && doc.authorized), purposes: doc ? doc.purposes : [] };
}

/** user.login：无身份入参，返回 openid、用户基础信息与隐私授权状态（FR-M4-01） */
async function login(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const user = await findUser(ctx, openid);
  const privacy = await privacyState(ctx, openid);
  return common.ok({ openid, registered: !!user, profile: publicProfile(user), privacy });
}

/** user.identityCheck：交易前身份门禁（D-18、DG-07） */
async function identityCheck(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const user = await findUser(ctx, openid);
  const privacy = await privacyState(ctx, openid);
  return common.ok({
    registered: !!user,
    profile: publicProfile(user),
    guideVersion: privacy.guideVersion || GUIDE_VERSION,
    privacyAuthorized: privacy.authorized
  });
}

/**
 * user.quickRegister：微信 phoneCode 云调用解密或用户手动填写手机号 + 昵称 msgSecCheck，
 * 同事务写 users 与 privacy_consent（6.4），显式写 _openid，手机号不存明文、不落日志。
 */
async function quickRegister(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const { phoneCode, manualPhone, nickname, guideVersion } = event;
  const manual = !phoneCode;
  if (phoneCode !== undefined && (typeof phoneCode !== 'string' || !phoneCode)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, 'phoneCode 不合法');
  }
  if (manual && (typeof manualPhone !== 'string' || !/^1[3-9]\d{9}$/.test(manualPhone.trim()))) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '手机号格式不正确');
  }
  if (!nickname || typeof nickname !== 'string' || nickname.length > 32) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '昵称不合法');
  }
  if (guideVersion && guideVersion !== GUIDE_VERSION) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '指引版本不匹配');
  }
  if (await findUser(ctx, openid)) throw new common.AppError(common.CODES.INVALID_PARAM, '已注册');

  // 微信昵称内容安全检测（config.json 已声明 security.msgSecCheck）
  // 未配置账号级 AK/SK 时降级跳过自动检测（与 fn_content.autoCheckEnabled 口径一致），配置后自动恢复
  const sec = ctx.openapi && ctx.openapi.security;
  if (sec && typeof sec.msgSecCheck === 'function') {
    const check = await sec.msgSecCheck({
      content: nickname, version: 2, scene: 1, openid
    });
    if (check && check.result && check.result.suggest !== 'pass') {
      throw new common.AppError(common.CODES.CONTENT_REJECTED);
    }
  }

  let resolvedPhone;
  if (manual) {
    resolvedPhone = manualPhone.trim();
  } else {
    // phoneCode 一次性使用，不缓存；云调用返回明文仅在本函数内存中使用
    const pn = ctx.openapi && ctx.openapi.phonenumber;
    if (!pn || typeof pn.getPhoneNumber !== 'function') {
      throw new common.AppError(common.CODES.INTERNAL_ERROR, '未配置云调用密钥，无法解密微信手机号，请手动填写手机号');
    }
    const phoneRes = await pn.getPhoneNumber({ code: phoneCode });
    const info = (phoneRes && (phoneRes.phoneInfo || phoneRes.phone_info)) || {};
    resolvedPhone = info.purePhoneNumber || info.pure_phone_number || info.phoneNumber;
    if (!resolvedPhone) throw new common.AppError(common.CODES.INVALID_PARAM, '手机号解密失败');
  }
  const fields = common.phoneFields(resolvedPhone, process.env);

  // phoneHash 被其他 OPENID 占用：明确提示并引导客服，不覆盖他人资料（Q-17）
  const conflict = await userColl(ctx).where({ phoneHash: fields.phoneHash }).limit(1).get();
  const other = conflict.data && conflict.data[0];
  if (other && other._openid !== openid) throw new common.AppError(common.CODES.PHONE_CONFLICT);

  await common.withTransaction(async (transaction) => {
    const now = ctx.db.serverDate ? ctx.db.serverDate() : new Date();
    await transaction.collection('users').add({
      data: Object.assign({
        _openid: openid, // 云函数写入不会自动注入，须显式赋值（表 6-2）
        nickname: nickname,
        avatar: '',
        status: 1,
        createdAt: now,
        updatedAt: now
      }, fields)
    });
    await transaction.collection('privacy_consent').add({
      data: {
        _openid: openid,
        guideVersion: GUIDE_VERSION,
        authorized: true,
        purposes: PURPOSES,
        authorizedAt: now,
        createdAt: now
      }
    });
  }, { db: ctx.db });

  return common.ok({
    registered: true, phoneMasked: fields.phoneMasked, guideVersion: GUIDE_VERSION,
    phoneSource: manual ? 'manual' : 'wechat'
  });
}

async function getProfile(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const user = await findUser(ctx, openid);
  if (!user) throw new common.AppError(common.CODES.NOT_FOUND);
  return common.ok(publicProfile(user));
}

async function updateProfile(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  const user = await findUser(ctx, openid);
  if (!user) throw new common.AppError(common.CODES.NOT_FOUND);
  const patch = {};
  if (event.nickname !== undefined) {
    if (typeof event.nickname !== 'string' || event.nickname.length > 32) {
      throw new common.AppError(common.CODES.INVALID_PARAM, '昵称不合法');
    }
    const sec = ctx.openapi && ctx.openapi.security;
    if (sec && typeof sec.msgSecCheck === 'function') {
      const check = await sec.msgSecCheck({
        content: event.nickname, version: 2, scene: 1, openid
      });
      if (check && check.result && check.result.suggest !== 'pass') {
        throw new common.AppError(common.CODES.CONTENT_REJECTED);
      }
    }
    patch.nickname = event.nickname;
  }
  if (event.avatar !== undefined) patch.avatar = String(event.avatar);
  patch.updatedAt = ctx.db.serverDate ? ctx.db.serverDate() : new Date();
  await userColl(ctx).doc(user._id).update({ data: patch });
  return common.ok(publicProfile(Object.assign({}, user, patch)));
}

async function getPrivacySetting(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  return common.ok(await privacyState(ctx, openid));
}

async function authorizePrivacy(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  if (!Array.isArray(event.items) || !Array.isArray(event.purposes)) {
    throw new common.AppError(common.CODES.INVALID_PARAM, '缺少授权项或用途');
  }
  const res = await ctx.db.collection('privacy_consent').where({ _openid: openid }).limit(1).get();
  const doc = res.data && res.data[0];
  const now = ctx.db.serverDate ? ctx.db.serverDate() : new Date();
  if (doc) {
    await ctx.db.collection('privacy_consent').doc(doc._id).update({
      data: { authorized: true, purposes: event.purposes, items: event.items, authorizedAt: now }
    });
  } else {
    await ctx.db.collection('privacy_consent').add({
      data: { _openid: openid, guideVersion: GUIDE_VERSION, authorized: true, items: event.items, purposes: event.purposes, authorizedAt: now, createdAt: now }
    });
  }
  return common.ok({ authorized: true, guideVersion: GUIDE_VERSION });
}

/** user.delete：未完结订单/进行中团阻断 + 6.5 删除范围；资金记录脱敏留存而非硬删 */
async function deleteUser(event, ctx) {
  const openid = common.getOpenid(ctx.cloud, event);
  if (event.confirm !== true && event.confirm !== 'CONFIRM_DELETE') {
    throw new common.AppError(common.CODES.INVALID_PARAM, '缺少二次确认标识');
  }
  const pending = await ctx.db.collection('orders').where({
    openid, payStatus: ctx.db.command.in([0, 1])
  }).count();
  const running = await ctx.db.collection('pg_groups').where({
    leaderOpenid: openid, status: 0
  }).count();
  if ((pending.total || 0) > 0 || (running.total || 0) > 0) {
    throw new common.AppError(common.CODES.DELETE_BLOCKED);
  }

  await common.withTransaction(async (transaction) => {
    // 删除范围：users、privacy_consent、group_members 个人标识（6.5）
    const members = await transaction.collection('group_members').where({ openid }).get();
    for (const m of members.data || []) {
      await transaction.collection('group_members').doc(m._id).update({
        data: { openid: '', openidMasked: common.maskOpenid(openid), nickname: common.maskName(m.nickname) }
      });
    }
    const u = await transaction.collection('users').where({ _openid: openid }).limit(1).get();
    if (u.data && u.data[0]) await transaction.collection('users').doc(u.data[0]._id).remove();
    const consent = await transaction.collection('privacy_consent').where({ _openid: openid }).limit(1).get();
    if (consent.data && consent.data[0]) await transaction.collection('privacy_consent').doc(consent.data[0]._id).remove();
  }, { db: ctx.db });

  // 非事务批量清理（资金相关记录只脱敏不硬删，6.5）
  for (const name of ['subscriptions', 'notify_log']) {
    await ctx.db.collection(name).where({ openid }).remove();
  }
  await ctx.db.collection('orders').where({ openid }).update({
    data: { openid: '', openidMasked: common.maskOpenid(openid) }
  });
  await ctx.db.collection('enrollments').where({ openid }).update({
    data: { openid: '', openidMasked: common.maskOpenid(openid) }
  });
  await ctx.db.collection('pg_groups').where({ leaderOpenid: openid }).update({
    data: { leaderOpenid: '', leaderMasked: common.maskOpenid(openid) }
  });
  await common.writeOpLog(ctx.db, { action: 'user.delete', openid });
  return common.ok({
    deleted: true,
    scope: '用户资料、隐私授权、订阅与通知记录、团成员个人标识；资金相关记录脱敏留存',
    progressQueryable: true
  });
}

module.exports = {
  'user.login': login,
  'user.identityCheck': identityCheck,
  'user.quickRegister': quickRegister,
  'user.getProfile': getProfile,
  'user.updateProfile': updateProfile,
  'user.getPrivacySetting': getPrivacySetting,
  'user.authorizePrivacy': authorizePrivacy,
  'user.delete': deleteUser
};
