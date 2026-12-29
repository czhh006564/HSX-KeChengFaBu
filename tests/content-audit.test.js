/**
 * 内容审核链路单测：仅人工复核降级模式与自动检测模式
 * 零依赖：node --test tests/*.test.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const common = require('../cloudfunctions/common');
const content = require('../cloudfunctions/fn_content/actions');

const ENV = { MPS_ADMIN_TOKEN_KEY: 'test-admin-secret' };

function makeCtx(withOpenapi) {
  const docs = { content_audit: [], op_logs: [] };
  const calls = [];
  return {
    docs, calls,
    cloud: {},
    openapi: withOpenapi ? {
      security: {
        msgSecCheck: async (args) => { calls.push(['msgSecCheck', args]); return { result: { suggest: 'pass' } }; },
        imgSecCheck: async (args) => { calls.push(['imgSecCheck', args]); return { errCode: 0 }; },
        mediaCheckAsync: async () => { throw new Error('not used'); }
      }
    } : undefined,
    db: {
      command: { in: (v) => ({ __in: v }) },
      collection(name) {
        return {
          async add({ data }) {
            if (!docs[name]) docs[name] = [];
            const doc = Object.assign({ _id: 'audit-' + (docs[name].length + 1) }, data);
            docs[name].push(doc);
            return { _id: doc._id };
          },
          where(where) {
            const match = (d) => Object.keys(where).every((k) =>
              Array.isArray(where[k].__in) ? where[k].__in.includes(d[k]) : d[k] === where[k]);
            return {
              async count() { return { total: (docs[name] || []).filter(match).length }; },
              limit() { return { async get() { return { data: (docs[name] || []).filter(match) }; } }; }
            };
          },
          doc(id) {
            return { async update({ data }) {
              const doc = (docs[name] || []).find((d) => d._id === id);
              if (doc) Object.assign(doc, data);
            } };
          }
        };
      }
    }
  };
}

function token() {
  return common.issueToken('ops_zhang', common.ROLES.OPS, ENV).token;
}

test('仅人工复核模式：无 AK/SK 时跳过自动检测并保留人工复核门禁', async () => {
  const prev = process.env.MPS_ADMIN_TOKEN_KEY;
  const prevFlag = process.env.MPS_AUTO_CONTENT_CHECK;
  process.env.MPS_ADMIN_TOKEN_KEY = ENV.MPS_ADMIN_TOKEN_KEY;
  delete process.env.MPS_AUTO_CONTENT_CHECK;
  try {
    const ctx = makeCtx(false);
    assert.equal(content.autoCheckEnabled(ctx), false);
    const base = { token: token(), targetType: 'course', targetId: 'c1' };
    const text = await content['content.checkText'](Object.assign({}, base, { text: '寒假课程' }), ctx);
    const img = await content['content.checkImage'](Object.assign({}, base, { fileID: 'cloud://env/default/courses/a.jpg' }), ctx);
    assert.equal(text.code, 'OK');
    assert.equal(text.data.autoCheck, false);
    assert.equal(text.data.status, content.AUDIT_STATUS.PASSED);
    assert.equal(img.data.autoCheck, false);
    assert.equal(ctx.docs.content_audit.length, 2);
    assert.ok(ctx.docs.content_audit.every((d) => d.autoCheck === false && d.status === 1));
    assert.equal(ctx.docs.op_logs.filter((l) => l.action === 'content.autoCheckSkipped').length, 2);

    // 未人工复核不得发布
    await assert.rejects(() => content['content.publish'](base, ctx), (e) => e.code === 'CONTENT_REJECTED');
    const reviewed = await content['content.review'](Object.assign({}, base, { approved: true }), ctx);
    assert.equal(reviewed.data.status, content.AUDIT_STATUS.REVIEW_PASSED);
    const published = await content['content.publish'](base, ctx);
    assert.equal(published.code, 'OK');
    assert.equal(published.data.status, 2);
  } finally {
    if (prev === undefined) delete process.env.MPS_ADMIN_TOKEN_KEY;
    else process.env.MPS_ADMIN_TOKEN_KEY = prev;
    if (prevFlag === undefined) delete process.env.MPS_AUTO_CONTENT_CHECK;
    else process.env.MPS_AUTO_CONTENT_CHECK = prevFlag;
  }
});

test('配置 AK/SK 后自动启用微信检测；MPS_AUTO_CONTENT_CHECK=0 可强制跳过', async () => {
  const prev = process.env.MPS_ADMIN_TOKEN_KEY;
  const prevFlag = process.env.MPS_AUTO_CONTENT_CHECK;
  process.env.MPS_ADMIN_TOKEN_KEY = ENV.MPS_ADMIN_TOKEN_KEY;
  delete process.env.MPS_AUTO_CONTENT_CHECK;
  try {
    const ctx = makeCtx(true);
    assert.equal(content.autoCheckEnabled(ctx), true);
    const base = { token: token(), targetType: 'course', targetId: 'c2' };
    const text = await content['content.checkText'](Object.assign({}, base, { text: '寒假课程' }), ctx);
    const img = await content['content.checkImage'](Object.assign({}, base, { fileID: 'cloud://env/default/courses/a.jpg' }), ctx);
    assert.equal(text.data.autoCheck, true);
    assert.equal(img.data.autoCheck, true);
    assert.deepEqual(ctx.calls.map((c) => c[0]), ['msgSecCheck', 'imgSecCheck']);

    process.env.MPS_AUTO_CONTENT_CHECK = '0';
    assert.equal(content.autoCheckEnabled(ctx), false);
  } finally {
    if (prev === undefined) delete process.env.MPS_ADMIN_TOKEN_KEY;
    else process.env.MPS_ADMIN_TOKEN_KEY = prev;
    if (prevFlag === undefined) delete process.env.MPS_AUTO_CONTENT_CHECK;
    else process.env.MPS_AUTO_CONTENT_CHECK = prevFlag;
  }
});
