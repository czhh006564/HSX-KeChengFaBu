/**
 * 图片压缩与上传链路单测
 * 零依赖：node --test tests/*.test.js
 * 覆盖：标题图与长图 256KB 边界、压缩后尺寸、上传入参校验、弹窗标题图检测链路。
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const common = require('../cloudfunctions/common');
const adminActions = require('../cloudfunctions/fn_admin/actions');

const MAX_BYTES = 256 * 1024;
const ENV = {
  MPS_PHONE_ENC_KEY: 'a2V5LXRlc3QtMzItYnl0ZS1mb3ItYWVzLWduYy1lbmNyeXB0aW9u',
  MPS_PHONE_HASH_KEY: 'test-hash-secret',
  MPS_ADMIN_TOKEN_KEY: 'test-admin-secret'
};

function makeToken(role) {
  return common.issueToken('ops_zhang', role || common.ROLES.OPS, ENV).token;
}

function makeJpeg(size) {
  const buf = Buffer.alloc(size, 0x11);
  Buffer.from([0xff, 0xd8, 0xff]).copy(buf);
  return buf;
}

function makeCtx() {
  const uploads = [], logs = [], calls = [];
  return {
    uploads, logs, calls,
    cloud: {
      uploadFile: async (opts) => {
        uploads.push(opts);
        return { fileID: 'cloud://panicky-ptarmigan-d7dr290e0c7ee8/' + opts.cloudPath };
      },
      callFunction: async (opts) => {
        calls.push(opts);
        return { result: { code: 'OK', data: { status: 1 } } };
      }
    },
    db: {
      collection(name) {
        return { add: async ({ data }) => logs.push({ name, data }) };
      }
    }
  };
}

/* ---------- 标题图与长图 256KB 边界 ---------- */
test('validateCourse: 标题图与长图 256KB 边界、顺序与真实 fileID', () => {
  const base = { title: '少儿英语', enrollPrice: 128000, groupPrice: 98000,
    groupSize: 2, durationHours: 48, groupEnabled: true, publicJoinEnabled: true };
  const images = [
    { fileID: 'cloud://env/courses/1.jpg', size: MAX_BYTES, name: 'p1.jpg' },
    { fileID: 'cloud://env/courses/2.jpg', size: 1024, name: 'p2.jpg' }
  ];
  const ok = adminActions.validateCourse(Object.assign({}, base, {
    titleImage: 'cloud://env/courses/t.jpg', titleImageSize: MAX_BYTES, images
  }));
  assert.equal(ok.titleImageSize, MAX_BYTES);
  assert.deepEqual(ok.images.map((i) => i.fileID), images.map((i) => i.fileID));

  assert.throws(() => adminActions.validateCourse(Object.assign({}, base, {
    titleImage: 'cloud://env/courses/t.jpg', titleImageSize: MAX_BYTES + 1
  })), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse(Object.assign({}, base, {
    titleImage: { fileID: 'cloud://env/courses/t.jpg', size: MAX_BYTES + 1 }
  })), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse(Object.assign({}, base, {
    titleImage: 'cloud://PLACEHOLDER/courses/t.jpg', titleImageSize: 1024
  })), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse(Object.assign({}, base, {
    images: [{ fileID: 'cloud://env/courses/1.jpg', size: MAX_BYTES + 1 }]
  })), (e) => e.code === 'INVALID_PARAM');
  assert.throws(() => adminActions.validateCourse(Object.assign({}, base, {
    images: new Array(7).fill({ fileID: 'cloud://env/courses/1.jpg', size: 1 })
  })), (e) => e.code === 'INVALID_PARAM');
});

/* ---------- admin.uploadImage 入参校验与云存储上传 ---------- */
test('admin.uploadImage: 目录/格式/大小/文件头校验与真实 fileID', async () => {
  const prev = process.env.MPS_ADMIN_TOKEN_KEY;
  process.env.MPS_ADMIN_TOKEN_KEY = ENV.MPS_ADMIN_TOKEN_KEY;
  try {
    const token = makeToken();
    const data = makeJpeg(MAX_BYTES).toString('base64');
    const ctx = makeCtx();
    const res = await adminActions['admin.uploadImage']({ token, dir: 'courses', mime: 'image/jpeg', data }, ctx);
    assert.equal(res.code, 'OK');
    assert.equal(res.data.size, MAX_BYTES);
    assert.ok(res.data.fileID.startsWith('cloud://'));
    assert.ok(/^default\/courses\/\d{8}-[0-9a-f]{16}\.jpg$/.test(res.data.cloudPath));
    assert.equal(ctx.uploads.length, 1);
    assert.equal(ctx.uploads[0].fileContent.length, MAX_BYTES);

    const prevBucket = process.env.MPS_STORAGE_BUCKET;
    process.env.MPS_STORAGE_BUCKET = 'mps';
    try {
      const custom = await adminActions['admin.uploadImage']({ token, dir: 'popup', mime: 'image/jpeg', data }, makeCtx());
      assert.ok(custom.data.cloudPath.startsWith('mps/popup/'));
    } finally {
      if (prevBucket === undefined) delete process.env.MPS_STORAGE_BUCKET;
      else process.env.MPS_STORAGE_BUCKET = prevBucket;
    }
    assert.ok(ctx.logs.some((l) => l.name === 'op_logs' && l.data.action === 'admin.uploadImage'));

    const bad = [
      { dir: 'other', mime: 'image/jpeg', data },
      { dir: 'popup', mime: 'image/gif', data },
      { dir: 'popup', mime: 'image/jpeg', data: makeJpeg(MAX_BYTES + 1).toString('base64') },
      { dir: 'popup', mime: 'image/jpeg', data: 'not-base64!!!' },
      { dir: 'popup', mime: 'image/png', data } // JPEG 内容冒充 PNG
    ];
    for (const item of bad) {
      await assert.rejects(() => adminActions['admin.uploadImage'](Object.assign({ token }, item), makeCtx()),
        (e) => e.code === 'INVALID_PARAM');
    }
    await assert.rejects(() => adminActions['admin.uploadImage']({ dir: 'popup', mime: 'image/jpeg', data }),
      (e) => e.code === 'NO_PERMISSION');

    const deniedCtx = makeCtx();
    deniedCtx.cloud.uploadFile = async () => {
      throw Object.assign(new Error('uploadFile:fail Access Denied'), { errCode: -503001 });
    };
    await assert.rejects(() => adminActions['admin.uploadImage']({ token, dir: 'courses', mime: 'image/jpeg', data }, deniedCtx),
      (e) => e.code === 'NO_PERMISSION');

    const badResCtx = makeCtx();
    badResCtx.cloud.uploadFile = async () => ({});
    await assert.rejects(() => adminActions['admin.uploadImage']({ token, dir: 'courses', mime: 'image/jpeg', data }, badResCtx),
      (e) => !e.code && /fileID/.test(e.message));
  } finally {
    if (prev === undefined) delete process.env.MPS_ADMIN_TOKEN_KEY;
    else process.env.MPS_ADMIN_TOKEN_KEY = prev;
  }
});

/* ---------- 弹窗标题图校验与检测链路 ---------- */
test('popupUpsert: 标题图 ≤256KB、白名单不变且触发 content.checkImage', async () => {
  const prev = process.env.MPS_ADMIN_TOKEN_KEY;
  process.env.MPS_ADMIN_TOKEN_KEY = ENV.MPS_ADMIN_TOKEN_KEY;
  try {
    const token = makeToken();
    const payload = { token, courseId: 'c1', title: '弹窗标题', rule: '规则摘要',
      titleImage: 'cloud://env/popup/title.jpg', titleImageSize: MAX_BYTES };
    const ctx = makeCtx();
    const res = await adminActions['admin.popupUpsert'](payload, ctx);
    assert.equal(res.code, 'OK');
    assert.ok(res.data.checks.length >= 3);
    assert.ok(ctx.calls.some((c) => c.name === 'fn_content' &&
      c.data.action === 'content.checkImage' && c.data.fileID === payload.titleImage));
    assert.equal(ctx.logs.some((l) => l.name === 'popup_config' && 'titleImageSize' in l.data), false);

    await assert.rejects(() => adminActions['admin.popupUpsert'](
      Object.assign({}, payload, { titleImageSize: MAX_BYTES + 1 }), makeCtx()),
    (e) => e.code === 'INVALID_PARAM');
    await assert.rejects(() => adminActions['admin.popupUpsert'](
      Object.assign({}, payload, { jumpUrl: '/evil' }), makeCtx()),
    (e) => e.code === 'INVALID_PARAM');
    assert.deepEqual(adminActions.POPUP_CONTENT_FIELDS,
      ['courseId', 'title', 'titleImage', 'meta', 'rule', 'note', 'startTime', 'endTime']);
  } finally {
    if (prev === undefined) delete process.env.MPS_ADMIN_TOKEN_KEY;
    else process.env.MPS_ADMIN_TOKEN_KEY = prev;
  }
});

/* ---------- 管理端 Canvas 压缩：等比缩放 + 质量递减 ---------- */
test('MPSImage.compressImage: 等比缩放并压缩至 256KB 内，极端超限报错', async () => {
  const saved = {
    window: globalThis.window, Image: globalThis.Image,
    document: globalThis.document, URL: globalThis.URL
  };
  let forceFail = false;
  let lastSize = null;
  const sizes = [];
  const nativeCreateObjectURL = URL.createObjectURL;
  const nativeRevokeObjectURL = URL.revokeObjectURL;
  globalThis.window = globalThis;
  globalThis.Image = class {
    set src(v) { this.naturalWidth = 4000; this.naturalHeight = 3000; if (this.onload) this.onload(); }
  };
  globalThis.URL.createObjectURL = () => 'blob:mock';
  globalThis.URL.revokeObjectURL = () => {};
  globalThis.document = {
    createElement() {
      return {
        width: 0, height: 0,
        getContext() { return { fillStyle: '', fillRect() {}, drawImage() {} }; },
        toBlob(cb, type, quality) {
          assert.equal(type, 'image/jpeg');
          const size = forceFail ? MAX_BYTES * 4 : Math.round(this.width * this.height * quality * 0.5);
          sizes.push(size);
          lastSize = size;
          cb(new Blob([new Uint8Array(Math.min(size, MAX_BYTES + 1))], { type }));
        }
      };
    }
  };
  const path = require.resolve('../admin/assets/image.js');
  delete require.cache[path];
  const MPSImage = require(path);
  try {
    const out = await MPSImage.compressImage({ type: 'image/jpeg', name: 'big.jpg' });
    assert.ok(out.size <= MAX_BYTES);
    assert.equal(out.blob.type, 'image/jpeg');
    assert.equal(out.width / out.height, 4 / 3);
    assert.ok(sizes.length > 1, '应经历质量递减或缩放循环');
    assert.equal(out.size, lastSize);
    forceFail = true;
    await assert.rejects(() => MPSImage.compressImage({ type: 'image/jpeg' }), /超过 256KB/);
  } finally {
    delete require.cache[path];
    globalThis.window = saved.window;
    globalThis.Image = saved.Image;
    globalThis.document = saved.document;
    globalThis.URL.createObjectURL = nativeCreateObjectURL;
    globalThis.URL.revokeObjectURL = nativeRevokeObjectURL;
  }
});
