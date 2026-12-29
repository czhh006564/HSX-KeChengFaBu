/**
 * 一键注册与手动手机号兜底单测：
 * - 组件在 getPhoneNumber 失败/拒绝时切换手动填写，校验手机号并触发 regsubmit
 * - 云函数 user.quickRegister 同时支持 phoneCode 与手动 phone，复用加密/脱敏/冲突校验
 * 零依赖：node --test tests/*.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const spec = { methods: {} };
globalThis.Component = (obj) => Object.assign(spec, obj);
delete require.cache[require.resolve('../miniprogram/components/quick-register/index.js')];
require('../miniprogram/components/quick-register/index.js');
delete globalThis.Component;

function instance() {
  const data = {
    nickname: '', phoneAuthorized: false, phoneCode: '', manualMode: false,
    manualPhone: '', manualTip: '', localError: '', canSubmit: false, guideVersion: 'v1.3'
  };
  return {
    data,
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { this.lastEvent = { name, detail }; },
    _syncCanSubmit: spec.methods._syncCanSubmit
  };
}

test('getPhoneNumber 失败/无权限/隐私限制时切换手动填写，不中断注册流程', () => {
  const cases = [
    ['getPhoneNumber:fail user deny', /手动填写手机号/],
    ['getPhoneNumber:fail no permission', /未开通/],
    ['getPhoneNumber:fail privacy authorization required', /隐私保护指引/],
    ['getPhoneNumber:fail unknown', /手动填写手机号/]
  ];
  for (const [errMsg, tip] of cases) {
    const comp = instance();
    spec.methods.onGetPhone.call(comp, { detail: { errMsg } });
    assert.equal(comp.lastEvent, undefined, '失败时不应触发 regdeny 中断流程');
    assert.equal(comp.data.manualMode, true);
    assert.equal(comp.data.phoneAuthorized, false);
    assert.equal(comp.data.phoneCode, '');
    assert.match(comp.data.manualTip, tip);
  }
});

test('getPhoneNumber 成功时清除手动态并发出清错事件', () => {
  const comp = instance();
  spec.methods.onGetPhone.call(comp, { detail: { code: 'phone-code-once' } });
  assert.equal(comp.data.phoneAuthorized, true);
  assert.equal(comp.data.phoneCode, 'phone-code-once');
  assert.equal(comp.data.manualMode, false);
  assert.equal(comp.lastEvent.name, 'regerror');
  assert.equal(comp.lastEvent.detail.clear, true);
});

test('手动填写模式：校验手机号与昵称后以 phone 触发 regsubmit', () => {
  const comp = instance();
  spec.methods.onUseManual.call(comp);
  assert.equal(comp.data.manualMode, true);

  spec.methods.onManualPhone.call(comp, { detail: { value: '12345' } });
  spec.methods.onNickname.call(comp, { detail: { value: '学员' } });
  assert.equal(comp.data.canSubmit, false);
  spec.methods.onSubmit.call(comp);
  assert.equal(comp.lastEvent, undefined);
  assert.match(comp.data.localError, /11位手机号/);

  spec.methods.onManualPhone.call(comp, { detail: { value: '13800138000' } });
  assert.equal(comp.data.canSubmit, true);
  spec.methods.onSubmit.call(comp);
  assert.equal(comp.lastEvent.name, 'regsubmit');
  assert.equal(comp.lastEvent.detail.manualPhone, '13800138000');
  assert.equal(comp.lastEvent.detail.phone, undefined);
  assert.equal(comp.lastEvent.detail.phoneCode, undefined);
  assert.equal(comp.lastEvent.detail.nickname, '学员');
  assert.doesNotThrow(() => require('../cloudfunctions/fn_user/common/index.js').assertNoClientIdentity(comp.lastEvent.detail));
});

test('授权模式仍以一次性 phoneCode 提交，取消时清空手动输入', () => {
  const comp = instance();
  spec.methods.onGetPhone.call(comp, { detail: { code: 'code-1' } });
  spec.methods.onNickname.call(comp, { detail: { value: '学员' } });
  assert.equal(comp.data.canSubmit, true);
  spec.methods.onSubmit.call(comp);
  assert.equal(comp.lastEvent.name, 'regsubmit');
  assert.equal(comp.lastEvent.detail.phoneCode, 'code-1');
  assert.equal(comp.data.phoneCode, '');

  spec.methods.onUseManual.call(comp);
  spec.methods.onManualPhone.call(comp, { detail: { value: '13800138000' } });
  spec.methods.onDeny.call(comp);
  assert.equal(comp.lastEvent.name, 'regdeny');
  assert.equal(comp.data.manualPhone, '');
  assert.equal(comp.data.canSubmit, false);
});

test('user.quickRegister：手动手机号与 phoneCode 均走同一注册事务且不落明文', async () => {
  const commonPath = require.resolve('../cloudfunctions/fn_user/common/index.js');
  const added = [];
  const realCommon = require(commonPath);
  const stub = Object.assign({}, realCommon, {
    phoneFields: (phone) => ({ phoneEnc: 'ENC:' + phone, phoneMasked: phone.slice(0, 3) + '****' + phone.slice(7), phoneHash: 'HASH:' + phone }),
    withTransaction: async (fn) => fn({ collection: () => ({ add: async (doc) => added.push(doc.data) }) })
  });
  require.cache[commonPath] = { id: commonPath, filename: commonPath, loaded: true, exports: stub };
  delete require.cache[require.resolve('../cloudfunctions/fn_user/actions.js')];
  const actions = require('../cloudfunctions/fn_user/actions.js');
  const actionsPath = require.resolve('../cloudfunctions/fn_user/actions.js');

  const ctx = {
    cloud: { getWXContext: () => ({ OPENID: 'openid-1' }) },
    openapi: {
      security: { msgSecCheck: async () => ({ result: { suggest: 'pass' } }) },
      phonenumber: { getPhoneNumber: async () => ({ phoneInfo: { purePhoneNumber: '13900139000' } }) }
    },
    db: {
      collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ data: [] }) }) }) })
    }
  };

  try {
    await assert.rejects(
      actions['user.quickRegister']({ manualPhone: '123', nickname: '学员' }, ctx),
      (err) => err.code === 'INVALID_PARAM'
    );
    await assert.rejects(
      actions['user.quickRegister']({ phone: '13800138000', nickname: '学员' }, ctx),
      (err) => err.code === 'INVALID_PARAM' && /禁止客户端身份字段/.test(err.message)
    );

    const manual = await actions['user.quickRegister']({ manualPhone: '13800138000', nickname: '学员' }, ctx);
    assert.equal(manual.code, 'OK');
    assert.equal(manual.data.phoneSource, 'manual');
    assert.equal(manual.data.phoneMasked, '138****8000');
    assert.equal(added[0].phoneEnc, 'ENC:13800138000');
    assert.equal(added[0]._openid, 'openid-1');

    added.length = 0;
    const authed = await actions['user.quickRegister']({ phoneCode: 'code-1', nickname: '学员' }, ctx);
    assert.equal(authed.code, 'OK');
    assert.equal(authed.data.phoneSource, 'wechat');
    assert.equal(added[0].phoneEnc, 'ENC:13900139000');

    // 未配置 AK/SK（V2 环境 cloud.openapi 缺失）：手动手机号降级仍可注册，phoneCode 给出明确提示
    const degraded = { cloud: ctx.cloud, openapi: undefined, db: ctx.db };
    added.length = 0;
    const fallback = await actions['user.quickRegister']({ manualPhone: '13800138000', nickname: '学员' }, degraded);
    assert.equal(fallback.code, 'OK');
    assert.equal(added.length, 2);
    await assert.rejects(
      actions['user.quickRegister']({ phoneCode: 'code-1', nickname: '学员' }, degraded),
      (err) => err.code === 'INTERNAL_ERROR' && /未配置云调用密钥/.test(err.message)
    );
  } finally {
    delete require.cache[actionsPath];
    delete require.cache[commonPath];
  }
});
