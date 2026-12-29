/**
 * cloudfunctions/common 单测（S1.10、7.3、AC-T02/T05/T06）
 * 零依赖：node --test tests/*.test.js
 * 覆盖：幂等、脱敏、AES-256-GCM 信封加密与 phoneHash、限流窗口、游标分页、事务回滚、编号序列。
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const common = require('../cloudfunctions/common');
const dbInit = require('../scripts/db-init');

const ENV = {
  MPS_PHONE_ENC_KEY: crypto.randomBytes(32).toString('base64'),
  MPS_PHONE_HASH_KEY: 'test-hash-secret',
  MPS_ADMIN_TOKEN_KEY: 'test-admin-secret'
};

/* ---------- 统一错误码与响应格式 ---------- */
test('errors: ok/fail/toResponse 保持 {code,message,data}', () => {
  const ok = common.ok({ a: 1 });
  assert.deepEqual(Object.keys(ok).sort(), ['code', 'data', 'message']);
  assert.equal(ok.code, 'OK');
  assert.equal(common.fail('QUOTA_FULL').code, 'QUOTA_FULL');
  assert.equal(common.toResponse(new common.AppError('PHONE_CONFLICT')).code, 'PHONE_CONFLICT');
  assert.equal(common.toResponse(new Error('内部堆栈')).code, 'INTERNAL_ERROR');
});

test('errors: 未知异常记录 SDK code/requestId 与环境开关，仅在 MPS_DEBUG=1 时回传诊断', () => {
  const sdkErr = Object.assign(new Error('permission denied'), { code: 'PERMISSION_DENIED', requestId: 'req-123' });
  const res = common.toResponse(sdkErr, { action: 'course.list' });
  assert.equal(res.code, 'INTERNAL_ERROR');
  assert.equal(res.data, null);
  const prev = process.env.MPS_DEBUG;
  process.env.MPS_DEBUG = '1';
  try {
    const debug = common.toResponse(sdkErr, { action: 'course.list' });
    assert.equal(debug.code, 'INTERNAL_ERROR');
    assert.equal(debug.data.action, 'course.list');
    assert.equal(debug.data.error.code, 'PERMISSION_DENIED');
    assert.equal(debug.data.error.requestId, 'req-123');
    assert.equal(typeof debug.data.env.hasCLOUDBASE_APIKEY, 'boolean');
    assert.equal(debug.data.env.CLOUDBASE_APIKEY, undefined);
  } finally {
    if (prev === undefined) delete process.env.MPS_DEBUG;
    else process.env.MPS_DEBUG = prev;
  }
});

/* ---------- 上下文身份（AC-T02） ---------- */
test('context: 身份取 getWXContext，拒绝客户端身份入参', () => {
  const cloud = { getWXContext: () => ({ OPENID: 'o-abc123456' }) };
  assert.equal(common.getOpenid(cloud, { action: 'user.login' }), 'o-abc123456');
  assert.throws(() => common.getOpenid(cloud, { openid: 'fake' }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => common.getOpenid(cloud, { phone: '13800000000' }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => common.getOpenid({ getWXContext: () => ({}) }, {}), (e) => e.code === 'NO_IDENTITY');
  assert.equal(common.getOptionalOpenid({ getWXContext: () => ({}) }, {}), '');
});

/* ---------- 事务封装（4.3、6.4） ---------- */
test('transaction: withTransaction 委托 db.runTransaction 且异常原样上抛触发回滚', async () => {
  const fakeTx = { collection: () => ({}) };
  let called = 0;
  const db = { runTransaction: async (fn) => { called++; return fn(fakeTx); } };
  const r = await common.withTransaction(async (tx) => { assert.equal(tx, fakeTx); return 42; }, { db });
  assert.equal(r, 42);
  assert.equal(called, 1);
  await assert.rejects(
    () => common.withTransaction(async () => { throw new Error('rollback'); }, { db }),
    /rollback/
  );
});

/* ---------- 幂等键 ---------- */
test('idempotency: 键格式校验与重复判定', () => {
  assert.equal(common.assertIdempotencyKey('IDK-12345678'), 'IDK-12345678');
  assert.throws(() => common.assertIdempotencyKey('short'), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => common.assertIdempotencyKey('含中文的键'), (e) => e.code === 'INVALID_PARAM');
  assert.equal(common.isDuplicate({ data: [{ _id: '1' }] }), true);
  assert.equal(common.isDuplicate({ data: [] }), false);
  assert.equal(common.duplicateResponse({ first: true }).first, true);
});

/* ---------- 4 类编号（Q-05、签字件第四节） ---------- */
function makeSeqDb(seed) {
  const docs = Object.assign({}, seed || {});
  const calls = [];
  return {
    docs, calls,
    command: { inc: (n) => ({ __inc: n }) },
    collection() {
      return {
        doc(id) {
          return {
            async update({ data }) {
              if (!(id in docs)) throw new Error('document not exists');
              calls.push('update:' + id);
              docs[id] += data.value.__inc;
            },
            async get() { return { data: { value: docs[id] } }; }
          };
        },
        async add({ data }) {
          const key = data._id || ('auto_' + data.name);
          if (key in docs) throw new Error('duplicate');
          docs[key] = data.value;
          calls.push('add:' + (data._id || data.name));
          return { _id: key };
        }
      };
    }
  };
}

test('seq: 前缀 + YYYYMMDD + 4 位序列，id_seq 原子自增', async () => {
  const now = new Date('2026-12-23T01:02:03Z');
  assert.equal(common.dateStamp(now), '20261223');
  assert.equal(common.pad4(7), '0007');
  assert.equal(common.formatNumber('ENR', '20261223', 7), 'ENR202612230007');
  assert.throws(() => common.pad4(10000), (e) => e.code === 'INTERNAL_ERROR');

  const db1 = makeSeqDb({ ENR_20261223: 0 });
  assert.equal(await common.nextNumber(db1, 'ENR', now), 'ENR202612230001');
  assert.equal(db1.docs.ENR_20261223, 1);
  assert.equal(await common.nextNumber(db1, 'ENR', now), 'ENR202612230002');

  const db2 = makeSeqDb();
  assert.equal(await common.nextNumber(db2, common.PREFIXES.refund, now), 'RF202612230001');
  assert.equal(db2.calls[0], 'add:RF_20261223');

  // PG 底座：update 对不存在的文档静默无操作，随后 get 返回 404
  const db3 = makeSeqDb();
  db3.collection = function () {
    return {
      doc(id) {
        return {
          async update() { /* 不存在的文档静默无操作 */ },
          async get() { return { data: undefined }; }
        };
      },
      async add({ data }) {
        const key = data._id || ('auto_' + data.name);
        if (key in docs3) throw new Error('duplicate');
        docs3[key] = data.value;
        return { _id: key };
      }
    };
  };
  const docs3 = {};
  assert.equal(await common.nextNumber(db3, 'ENR', now), 'ENR202612230001');
  assert.equal(docs3.auto_ENR_20261223, 0); // 该桩的 update 为静默无操作，由 nextNumber 兜底返回 1
});

/* ---------- 游标分页 ---------- */
test('pagination: limit ≤100、游标编解码、出包 ≤16M、无遗漏', () => {
  assert.equal(common.normalizeLimit(1000), 100);
  assert.equal(common.normalizeLimit(0), 20);
  const cursor = common.encodeCursor({ createdAt: '2026-12-23T00:00:00Z', _id: 'doc-1' });
  assert.equal(common.decodeCursor(cursor)._id, 'doc-1');
  assert.equal(common.decodeCursor('not-base64'), null);

  const rows = Array.from({ length: 22 }, (_, i) => ({ _id: 'd' + i, createdAt: '2026-12-23T00:00:00Z' }));
  const page = common.paginate(rows, 20);
  assert.equal(page.list.length, 20);
  assert.equal(page.hasMore, true);
  assert.equal(common.decodeCursor(page.nextCursor)._id, 'd19');
  assert.equal(common.paginate(rows.slice(0, 5), 20).hasMore, false);
  assert.ok(common.assertPayloadSize(page.list) > 0);
  assert.throws(() => common.assertPayloadSize({ big: 'x'.repeat(16 * 1024 * 1024) }),
    (e) => e.code === 'INVALID_PARAM');
});

/* ---------- 脱敏（Q-09、Q-14、AC-T06） ---------- */
test('mask: 姓氏+**、账号/openid/手机号掩码与 20 人上限', () => {
  assert.equal(common.maskName('张小明'), '张**');
  assert.equal(common.maskAccount('ops_zhang'), 'ops_z***');
  assert.equal(common.maskOpenid('o3fABCDEFGH9a9'), 'u_o3***a9');
  assert.equal(common.maskPhone('13812345678'), '138****5678');
  const members = common.maskMembers(Array.from({ length: 25 }, () => '李雷'));
  assert.equal(members.list.length, 20);
  assert.equal(members.extraText, '等 25 人');
});

/* ---------- AES-256-GCM 信封加密 + HMAC-SHA256 phoneHash ---------- */
test('crypto: 加解密往返、phoneHash 稳定、不存明文、缺密钥即失败', () => {
  const phone = '13812345678';
  const enc = common.encryptPhone(phone, ENV);
  assert.notEqual(enc, phone);
  assert.equal(common.decryptPhone(enc, ENV), phone);
  assert.notEqual(common.encryptPhone(phone, ENV), enc);
  assert.equal(common.phoneHash(phone, ENV), common.phoneHash(phone, ENV));
  assert.notEqual(common.phoneHash(phone, ENV), common.phoneHash('13900000000', ENV));
  const fields = common.phoneFields(phone, ENV);
  assert.equal(fields.phoneMasked, '138****5678');
  assert.ok(fields.phoneHash && fields.phoneEnc);
  assert.equal(JSON.stringify(fields).includes(phone), false);
  assert.throws(() => common.encryptPhone(phone, {}), (e) => e.code === 'INTERNAL_ERROR');
  assert.throws(() => common.phoneHash(phone, {}), (e) => e.code === 'INTERNAL_ERROR');
});

/* ---------- 限流窗口（D-14、Q-11） ---------- */
function makeLogDb(total) {
  const added = [];
  const command = { lt: (v) => ({ __lt: v }), in: (v) => ({ __in: v }), inc: (v) => ({ __inc: v }) };
  return {
    added, command,
    collection(name) {
      return {
        async add({ data }) { added.push({ name, data }); return { _id: 'x' }; },
        where() {
          return {
            async count() { return { total: total || 0 }; },
            async remove() { return { stats: { removed: 0 } }; },
            async update() { return { stats: { updated: 0 } }; }
          };
        }
      };
    }
  };
}

test('ratelimit: openid+业务+时间窗计算、命中写 risk_log、弹窗留痕不纳入限流', async () => {
  const now = new Date('2026-12-23T10:24:00Z');
  assert.equal(common.windowStart(now, 300000).toISOString(), '2026-12-23T10:20:00.000Z');
  assert.equal(common.windowKey('o1', 'group.create', now), 'o1:group.create:' + common.windowStart(now).getTime());
  assert.equal(common.isRateLimited(5, 5), true);
  assert.equal(common.isRateLimited(4, 5), false);

  const db = makeLogDb(0);
  const r = await common.checkRateLimit(db, { openid: 'o1', bizType: 'group.create', max: 5, now });
  assert.equal(r.limited, false);
  assert.equal(db.added.length, 1);
  assert.equal(db.added[0].name, 'risk_log');
  assert.notEqual(db.added[0].data.openid, 'o1');
  assert.equal(db.added[0].data.action, 'PASS');

  const db2 = makeLogDb(5);
  assert.equal((await common.checkRateLimit(db2, { openid: 'o1', bizType: 'share', max: 5, now })).limited, true);
  assert.equal(db2.added[0].data.action, 'RATE_LIMITED');

  const db3 = makeLogDb(0);
  await common.logPopupRisk(db3, { openid: 'o1', configId: 'POPUP1', action: 'click', now });
  assert.equal(db3.added[0].data.rateLimited, false);
  assert.equal(db3.added[0].data.bizType, 'popup');
});

/* ---------- 日志脱敏与 180 天留存 ---------- */
test('logs: 180 天到期、剔除明文、账号与 openid 掩码、到期清理', async () => {
  const now = new Date('2026-12-23T00:00:00Z');
  assert.equal(common.RETENTION_DAYS, 180);
  assert.equal(common.retentionCutoff(now).toISOString().slice(0, 10), '2026-06-26');
  const safe = common.safeLogFields({ account: 'ops_zhang', openid: 'o3fABCDEFGH9a9', phone: '13812345678', action: 'publish' });
  assert.equal(safe.accountMasked, 'ops_z***');
  assert.equal(safe.openidMasked, 'u_o3***a9');
  assert.equal('phone' in safe, false);
  assert.equal(safe.action, 'publish');

  const db = makeLogDb(0);
  const result = await common.cleanupExpiredLogs(db, now);
  assert.equal(result.cutoff.toISOString().slice(0, 10), '2026-06-26');
  assert.deepEqual(Object.keys(result.results).sort(), ['notify_log', 'op_logs', 'risk_log']);
});

/* ---------- 管理端 token 与角色 ---------- */
test('auth: token 签名校验、角色门禁、密码校验', () => {
  const now = Date.now();
  const issued = common.issueToken('ops_zhang', common.ROLES.OPS, ENV, now);
  const payload = common.verifyToken(issued.token, ENV, now);
  assert.equal(payload.role, 'ops');
  assert.throws(() => common.verifyToken(issued.token + 'x', ENV, now), (e) => e.code === 'NO_PERMISSION');
  assert.throws(() => common.verifyToken(issued.token, ENV, now + common.TOKEN_TTL_MS + 1), (e) => e.code === 'NO_PERMISSION');
  assert.equal(common.assertAdmin({ token: issued.token }, [common.ROLES.OPS], ENV, now).accountMasked, 'ops_z***');
  assert.throws(() => common.assertAdmin({ token: issued.token }, [common.ROLES.ADMIN], ENV, now),
    (e) => e.code === 'NO_PERMISSION');
  const hash = 'salt1:' + common.hashPassword('pass123', 'salt1', ENV);
  assert.equal(common.verifyPassword('pass123', hash, ENV), true);
  assert.equal(common.verifyPassword('wrong', hash, ENV), false);
});

/* ---------- 数据模型元数据 ---------- */
test('db-init: 18 集合、权限口径与 id_seq 初始化', () => {
  assert.equal(dbInit.COLLECTIONS.length, 18);
  assert.equal(new Set(dbInit.COLLECTIONS).size, 18);
  assert.equal(dbInit.PERMISSION, '仅管理端（云函数）可读写');
  const docs = dbInit.initialSeqDocs('20261223');
  assert.equal(docs.length, 4);
  assert.equal(docs[0]._id, 'ENR_20261223');
  assert.equal(docs[0].value, 0);
  const indexes = require('../scripts/db-indexes.json');
  assert.equal(indexes.unique.length, 10);
  assert.equal(indexes.normal.length, 15);
  assert.equal(indexes.unique.find((x) => x.name === 'uk_activeKey').sparse, true);
});

/* ---------- S2.1 课程快照与规则披露 ---------- */
const courseActions = require('../cloudfunctions/fn_course/actions');
test('S2.1 按钮可用/禁用由服务端快照驱动，规则全文不折叠口径', () => {
  const base = { status: 2, enrollPrice: 128000, groupPrice: 98000, groupEnabled: true,
    groupSize: 2, durationHours: 48, remaining: 12, offlinePayEnabled: true, publicJoinEnabled: false };
  const snap = courseActions.actionSnapshot(base);
  assert.equal(snap.enrollEnabled, true);
  assert.equal(snap.remaining, 12);
  assert.equal(snap.groupEnabled, true);
  assert.equal(snap.publicJoinEnabled, false);
  assert.equal(courseActions.actionSnapshot(Object.assign({}, base, { remaining: 0 })).disableReason.includes('名额已满'), true);
  assert.equal(courseActions.actionSnapshot(Object.assign({}, base, { status: 3 })).enrollEnabled, false);
  assert.ok(courseActions.ruleText(base).includes('成团人数 2 人'));
  assert.ok(courseActions.ruleText(base).includes('原路退款'));
  for (const action of ['course.list', 'course.detail', 'course.rule', 'course.popup']) {
    assert.equal(typeof courseActions[action], 'function');
  }
});

/* ---------- S2.2 课程参数服务端强校验 ---------- */
const adminActions = require('../cloudfunctions/fn_admin/actions');
test('S2.2 团课参数与长图强校验（A-02、Q-19）', () => {
  const ok = adminActions.validateCourse({ title: '少儿英语', enrollPrice: 128000, groupPrice: 98000,
    groupSize: 2, durationHours: 48, groupEnabled: true, publicJoinEnabled: true,
    images: [{ fileID: 'a', size: 100 * 1024 }] });
  assert.equal(ok.publicJoinEnabled, true);
  assert.throws(() => adminActions.validateCourse({ groupPrice: 128000, enrollPrice: 128000 }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse({ groupSize: 1 }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse({ publicJoinEnabled: true }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse({ images: [{ size: 300 * 1024 }] }), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse({ images: new Array(7).fill({ size: 1 }) }), (e) => e.code === 'INVALID_PARAM');
});

/* ---------- S3.2 团详情快照与脱敏成员 ---------- */
const groupActions = require('../cloudfunctions/fn_group/actions');
test('S3.2 团详情快照、剩余时间与 20 人成员上限', () => {
  const expireAt = new Date(Date.now() + 3600 * 1000);
  const group = { status: 0, expireAt, currentSize: 1, groupSize: 2, groupPrice: 98000,
    enrollPrice: 128000, durationHours: 48, publicJoinEnabled: true, leaderOpenid: 'o1' };
  assert.ok(groupActions.remainingSeconds(group) > 3500);
  const snap = groupActions.snapshot(group, { status: 2, offlinePayEnabled: true }, false, false);
  assert.equal(snap.joinEnabled, true);
  assert.equal(snap.leaderOpenid, undefined); // 服务端不下发个人标识
  assert.equal(groupActions.snapshot(group, { status: 2 }, true, false).joinEnabled, false);
  assert.equal(groupActions.snapshot(Object.assign({}, group, { status: 2 }), { status: 2 }, false, false).joinEnabled, false);
});

/* ---------- S3.3 定时任务 5 分钟重入幂等 ---------- */
const timerActions = require('../cloudfunctions/fn_timer/actions');
test('S3.3 同任务 5 分钟内最多 1 次', async () => {
  const db = makeLogDb(0);
  const opts = { action: 'timer.scanExpire' };
  assert.equal(await timerActions.acquireTask({ db }, 'timer.scanExpire', opts), true);
  db.added.length = 0;
  assert.equal(await timerActions.acquireTask({ db }, 'timer.scanExpire', opts), true);
  db.added[0].name = 'risk_log';
  // 已有窗口标记时拒绝重复执行
  const db2 = makeLogDb(1);
  assert.equal(await timerActions.acquireTask({ db: db2 }, 'timer.scanExpire', opts), false);
  assert.equal(timerActions.WINDOW_MS, 5 * 60 * 1000);
  assert.equal(timerActions.TASK_NAMES.length, 3);
});

/* ---------- S2/S3 接口导出完整性 ---------- */
test('S2/S3 新增接口与事件映射导出完整', () => {
  const order = require('../cloudfunctions/fn_order/actions');
  const notify = require('../cloudfunctions/fn_notify/actions');
  const content = require('../cloudfunctions/fn_content/actions');
  const timer = require('../cloudfunctions/fn_timer/actions');
  const code = require('../cloudfunctions/fn_code/actions');
  assert.equal(typeof order.settleOrder, 'function');
  assert.equal(order.PAY_STATUS.PAID, 1);
  assert.equal(order.GROUP_STATUS.FORMED, 1);
  assert.equal(Object.keys(notify.EVENT_TEMPLATES).length, 5);
  assert.equal(typeof content['content.review'], 'function');
  assert.equal(content.AUDIT_STATUS.REVIEW_PASSED, 3);
  assert.equal(typeof timer['timer.reconcile'], 'function');
  assert.equal(code.SCENE_LENGTH, 16);
  assert.equal(code.PUBLISHED_PAGES.length, 15);
  assert.equal(require('../scripts/sync-common').FUNCTIONS.length, 9);
});
