/**
 * 阶段一静态检查（S1.10、8.2、AC-T02 / AC-T05 / AC-T06、7.3）
 * 用法：node scripts/check-static.js
 * 覆盖：端侧零直连与身份入参、9 份 config.json 与 7.1 一致性、加密脱敏与 180 天留存、
 *       app.json 恰好 15 页且无原生 tabBar、页面/组件文件齐全、全部 JS 语法检查。
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, '..');
const results = [];

function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function json(rel) {
  return JSON.parse(read(rel));
}

/** 静态扫描前剔除注释，避免把「禁止 xxx」的说明文字误判为调用 */
function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walk(dir, ext) {
  const out = [];
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p, ext));
    else if (entry.name.endsWith(ext)) out.push(p);
  }
  return out;
}

const FNS = ['fn_user', 'fn_course', 'fn_order', 'fn_group', 'fn_notify', 'fn_content', 'fn_admin', 'fn_timer', 'fn_code'];
const EXPECTED_OPENAPI = {
  fn_user: ['phonenumber.getPhoneNumber', 'security.msgSecCheck'],
  fn_course: [],
  fn_order: [],
  fn_group: [],
  fn_notify: ['subscribeMessage.send'],
  fn_content: ['security.msgSecCheck', 'security.imgSecCheck', 'security.mediaCheckAsync'],
  fn_admin: [],
  fn_timer: [],
  fn_code: ['wxacode.getUnlimited']
};

/* ---- JS 语法检查 ---- */
const jsFiles = [
  ...walk('cloudfunctions', '.js'), ...walk('scripts', '.js'),
  ...walk('miniprogram', '.js'), ...walk('admin', '.js'), ...walk('tests', '.js')
];
let syntaxErrors = 0;
for (const file of jsFiles) {
  try {
    cp.execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' });
  } catch (err) {
    syntaxErrors++;
    check('语法 ' + file, false, String(err.stderr || err.message));
  }
}
check('全部 JS 通过 node --check（' + jsFiles.length + ' 个文件）', syntaxErrors === 0, syntaxErrors + ' 个失败');

/* ---- AC-T02：端侧零直连、身份取 getWXContext、无客户端身份入参 ---- */
const miniJs = walk('miniprogram', '.js');
const directDb = miniJs.filter((f) => /wx\.cloud\.database\s*\(/.test(stripComments(read(f))));
check('AC-T02 端侧零直连（无 wx.cloud.database）', directDb.length === 0, directDb.join(', '));
const cloudFnJs = walk('cloudfunctions', '.js');
const clientIdentity = cloudFnJs.filter((f) => /\b(event|body|payload)\.(openid|_openid|OPENID)\b/.test(stripComments(read(f))));
check('AC-T02 云函数无客户端身份入参', clientIdentity.length === 0, clientIdentity.join(', '));
check('AC-T02 公共层使用 getWXContext().OPENID', /getWXContext\(\)/.test(read('cloudfunctions/common/context.js')));
check('AC-T02 管理端 token 在云函数内校验', /assertAdmin|verifyToken/.test(read('cloudfunctions/fn_admin/actions.js')));

/* ---- AC-T05：9 份 config.json 与计划 7.1 一致 ---- */
for (const fn of FNS) {
  const rel = 'cloudfunctions/' + fn + '/config.json';
  if (!fs.existsSync(path.join(ROOT, rel))) { check('AC-T05 ' + fn + ' config.json 存在', false); continue; }
  const cfg = json(rel);
  const api = (cfg.permissions && cfg.permissions.openapi) || [];
  const triggers = cfg.triggers || [];
  const ok = cfg.timeout > 0 && cfg.timeout <= 60 &&
    triggers.length <= 10 &&
    JSON.stringify(api.slice().sort()) === JSON.stringify(EXPECTED_OPENAPI[fn].slice().sort()) &&
    fs.existsSync(path.join(ROOT, 'cloudfunctions/' + fn + '/package.json')) &&
    fs.existsSync(path.join(ROOT, 'cloudfunctions/' + fn + '/index.js')) &&
    fs.existsSync(path.join(ROOT, 'cloudfunctions/' + fn + '/actions.js'));
  check('AC-T05 ' + fn, ok, 'timeout=' + cfg.timeout + ', triggers=' + triggers.length + ', openapi=' + api.join('/'));
}
const timerTriggers = json('cloudfunctions/fn_timer/config.json').triggers;
// 云函数 V2 不支持内置定时触发器，改由外部调度每 5 分钟调用 fn_timer
check('AC-T05 fn_timer 不配置 V2 不支持的内置定时触发器', timerTriggers.length === 0);
check('AC-T05 云函数 SDK 已升级至 V2 兼容版本', FNS.every((fn) =>
  json('cloudfunctions/' + fn + '/package.json').dependencies['wx-server-sdk'] === '5.0.1-beta.2'));

/* ---- AC-T06：加密、脱敏、留存期可验证 ---- */
const cryptoJs = read('cloudfunctions/common/crypto.js');
const logsJs = read('cloudfunctions/common/logs.js');
check('AC-T06 AES-256-GCM 信封加密', /aes-256-gcm/.test(cryptoJs) && /createCipheriv/.test(cryptoJs));
check('AC-T06 HMAC-SHA256 phoneHash', /createHmac\('sha256'/.test(cryptoJs));
check('AC-T06 不存明文手机号', /phoneFields/.test(cryptoJs) && !/phonePlain/.test(cryptoJs));
check('AC-T06 op_logs 脱敏规则', /safeLogFields/.test(logsJs) && /maskAccount|maskOpenid/.test(read('cloudfunctions/common/mask.js')));
check('AC-T06 180 天留存', /RETENTION_DAYS\s*=\s*180/.test(logsJs) && /cleanupExpiredLogs/.test(logsJs));

/* ---- app.json 15 页、无原生 tabBar、页面与组件文件齐全 ---- */
const appJson = json('miniprogram/app.json');
check('app.json 恰好 15 条路由', appJson.pages.length === 15, String(appJson.pages.length));
check('app.json 不启用原生 tabBar', !('tabBar' in appJson));
let missingPage = [];
for (const route of appJson.pages) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    if (!fs.existsSync(path.join(ROOT, 'miniprogram', route + ext))) missingPage.push(route + ext);
  }
  const pageJson = json('miniprogram/' + route + '.json');
  const tab = pageJson.usingComponents && pageJson.usingComponents['tab-bar'];
  const tabJson = tab
    ? path.resolve(path.join(ROOT, 'miniprogram'), path.dirname(route), tab + '.json')
    : '';
  if (!tab || !fs.existsSync(tabJson)) missingPage.push(route + ' 未挂三 Tab 组件');
}
check('15 页四件套与自定义三 Tab 组件齐全', missingPage.length === 0, missingPage.join(', '));
const components = fs.readdirSync(path.join(ROOT, 'miniprogram/components'));
check('5 个公共组件目录齐全', components.length === 5, components.join(','));
for (const c of components) {
  const ok = ['.js', '.json', '.wxml', '.wxss'].every((ext) =>
    fs.existsSync(path.join(ROOT, 'miniprogram/components', c, 'index' + ext)));
  check('组件 ' + c + ' 四件套', ok);
}

/* ---- 数据模型与共享层同步 ---- */
const indexes = json('scripts/db-indexes.json');
check('表 6-7 索引清单 10 唯一 + 15 普通', indexes.unique.length === 10 && indexes.normal.length === 15);
check('popup_config.activeKey 稀疏唯一', indexes.unique.some((i) => i.collection === 'popup_config' && i.sparse === true));
check('18 集合声明', require('./db-init').COLLECTIONS.length === 18);
const commonFiles = fs.readdirSync(path.join(ROOT, 'cloudfunctions/common')).filter((f) => f.endsWith('.js'));
check('公共层模块齐全（≥10 个）', commonFiles.length >= 10, commonFiles.join(','));
// 实施原则 4：各 fn_* 目录的 common/ 副本必须与源一致，否则部署会用到旧逻辑
let staleCopies = [];
for (const fn of FNS) {
  for (const file of commonFiles) {
    const src = path.join(ROOT, 'cloudfunctions/common', file);
    const dest = path.join(ROOT, 'cloudfunctions', fn, 'common', file);
    if (!fs.existsSync(dest) || fs.readFileSync(src, 'utf8') !== fs.readFileSync(dest, 'utf8')) {
      staleCopies.push(fn + '/common/' + file);
    }
  }
}
check('公共层已同步到 9 个云函数目录', staleCopies.length === 0, staleCopies.slice(0, 5).join(','));

/* ---- 表 7-2 接口全量覆盖（S2/S3/S4 功能代码） ---- */
const EXPECTED_ACTIONS = {
  fn_user: ['user.login', 'user.identityCheck', 'user.quickRegister', 'user.getProfile', 'user.updateProfile', 'user.getPrivacySetting', 'user.authorizePrivacy', 'user.delete'],
  fn_course: ['course.list', 'course.detail', 'course.rule', 'course.popup'],
  fn_code: ['scene.create', 'scene.resolve', 'code.get'],
  fn_order: ['order.createEnroll', 'order.createGroup', 'order.joinGroup', 'order.payCallback', 'order.confirmOffline', 'order.list', 'order.detail', 'order.refund', 'order.refundCallback', 'order.reconcile'],
  fn_group: ['group.detail', 'group.myList', 'group.records', 'group.publicList', 'group.form'],
  fn_notify: ['notify.subscribe', 'notify.send', 'notify.retry'],
  fn_content: ['content.checkText', 'content.checkImage', 'content.checkCallback', 'content.publish', 'content.offline', 'content.auditLog'],
  fn_admin: ['admin.login', 'admin.uploadImage', 'admin.courseUpsert', 'admin.courseList', 'admin.popupList', 'admin.popupUpsert', 'admin.popupPublish', 'admin.popupOffline', 'admin.orderList', 'admin.groupList', 'admin.confirmOffline', 'admin.dashboard'],
  fn_timer: ['timer.scanExpire', 'timer.scanActivity', 'timer.reconcile']
};
for (const fn of FNS) {
  let actions;
  try { actions = require(path.join(ROOT, 'cloudfunctions', fn, 'actions.js')); }
  catch (err) { check('表 7-2 ' + fn + ' 接口可加载', false, err.message); continue; }
  const missing = EXPECTED_ACTIONS[fn].filter((a) => typeof actions[a] !== 'function');
  check('表 7-2 ' + fn + ' 接口齐全（' + EXPECTED_ACTIONS[fn].length + ' 个）', missing.length === 0, missing.join(','));
}

/* ---- 管理端 9 页与内联脚本 ---- */
const adminHtml = walk('admin', '.html');
check('管理端 9 页 HTML 齐全', adminHtml.length === 9, adminHtml.join(','));
let inlineBad = 0, inlineCount = 0;
const tmp = path.join(ROOT, '.tmp-inline-check.js');
for (const file of adminHtml) {
  const html = read(file);
  const blocks = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  for (const block of blocks) {
    inlineCount++;
    fs.writeFileSync(tmp, block);
    try { cp.execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' }); }
    catch (err) { inlineBad++; check('内联脚本语法 ' + file, false, String(err.stderr || '').slice(0, 200)); }
  }
}
if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
check('管理端内联脚本语法（' + inlineCount + ' 段）', inlineBad === 0);

/* ---- WXML 合法性（小程序组件标签、无重复 class 属性） ---- */
const wxmlFiles = walk('miniprogram', '.wxml');
const badTags = [];
for (const file of wxmlFiles) {
  const text = read(file);
  if (/<(h[1-6]|p|div|span|a|ul|li|table|tr|td)\b/i.test(text)) badTags.push(file + ' 含非法 HTML 标签');
  if (/class="[^"]*"[^>]*class="/.test(text)) badTags.push(file + ' 含重复 class 属性');
}
check('WXML 标签与属性合法（' + wxmlFiles.length + ' 个文件）', badTags.length === 0, badTags.join(', '));

/* ---- 功能验收静态可核查项（9.3、AC-T03/T04/T07/T08/T09、AC-F10） ---- */
const orderJs = read('cloudfunctions/fn_order/actions.js');
const contentJs = read('cloudfunctions/fn_content/actions.js');
const adminJs = read('cloudfunctions/fn_admin/actions.js');
const userJs = read('cloudfunctions/fn_user/actions.js');
const timerJs = read('cloudfunctions/fn_timer/actions.js');
const p02Js = read('miniprogram/pages/course/detail.js');
const p08Js = read('miniprogram/pages/group/detail.js');
check('AC-T03 游标分页落地', /common\.paginate/.test(orderJs) && /common\.paginate/.test(read('cloudfunctions/fn_group/actions.js')));
check('AC-T04 下单/回调/线下确认幂等', /settleOrder/.test(orderJs) && /assertIdempotencyKey/.test(orderJs) && /repeated/.test(orderJs));
check('AC-T07 内容安全逐张检测 + 人工复核', /auditCourseContent/.test(adminJs) && /content\.review|function review/.test(contentJs) && /manualReview/.test(contentJs));
check('AC-T08 弹窗唯一生效事务与稀疏唯一索引', /popupPublish/.test(adminJs) && /activeKey: 'active'/.test(adminJs) && indexes.unique.some((i) => i.name === 'uk_activeKey' && i.sparse));
check('AC-T09 一键注册服务端安全与显式 _openid', /quickRegister/.test(userJs) && /_openid: openid/.test(userJs) && /phoneFields/.test(userJs));
check('AC-F10 悬浮栏单飞防抖', /createInflight/.test(p02Js) && /inflight\.acquire/.test(p02Js));
check('7.2 双入口单一实现', /admin\.confirmOffline/.test(adminJs) && /order\.confirmOffline/.test(adminJs) && /order\.reconcile/.test(timerJs));
check('S3.3 定时器 5 分钟重入幂等与 180 天清理', /WINDOW_MS\s*=\s*5 \* 60 \* 1000/.test(timerJs) && /acquireTask/.test(timerJs) && /cleanupExpiredLogs/.test(timerJs));
check('S3.4 限流与分享降级', /checkRateLimit/.test(orderJs) && /share\.degraded|RATE_LIMITED/.test(read('cloudfunctions/fn_code/actions.js')));
check('S3.5 分享多入口固定中性文案', /onShareAppMessage/.test(p08Js) && /onShareTimeline/.test(p08Js) && /NEUTRAL_TITLE/.test(p08Js));
check('S4.1 看板服务端实时统计', /admin\.dashboard|function dashboard/.test(adminJs) && /admin\.dashboard/.test(read('admin/dashboard.html')));
check('S0.3 内容安全异步回调由 fn_content 入口承接', /content\.checkCallback/.test(read('cloudfunctions/fn_content/index.js')) && /content\.checkCallback/.test(contentJs));
check('管理端跨云函数调用携带运营 token', /action !== 'admin\.login'\) data\.token/.test(read('admin/assets/common.js')));
check('S3.3 管理员补跑与降级入口', /force: *true/.test(read('admin/content/audit-log.html')) && /timer\.scanExpire/.test(read('admin/content/audit-log.html')));

/* ---- 页面可见文案与图片上传链路 ---- */
function visibleMarkup(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
}
const SPEC_RE = /(FR-|Q-\d+|AC-|DG-|IX-|D-\d+)/;
const pageFiles = [...walk('miniprogram', '.wxml'), ...walk('admin', '.html')];
const specPages = pageFiles.filter((f) => SPEC_RE.test(visibleMarkup(read(f))));
check('页面可见文案无 FR-/Q-/AC-/DG-/IX-/D- 编号（' + pageFiles.length + ' 个页面）',
  specPages.length === 0, specPages.join(', '));
const placeholderFiles = [...walk('miniprogram', ''), ...walk('admin', '')]
  .filter((f) => read(f).includes('cloud://PLACEHOLDER'));
check('无 cloud://PLACEHOLDER 假路径', placeholderFiles.length === 0, placeholderFiles.join(', '));

const imageJs = read('admin/assets/image.js');
const commonJs = read('admin/assets/common.js');
const pageJs = read('admin/assets/page.js');
const editHtml = read('admin/course/edit.html');
const popupHtml = read('admin/popup/manage.html');
check('上传走本地压缩（Canvas 等比缩放 + JPEG 质量递减）',
  /compressImage/.test(imageJs) && /createElement\('canvas'\)/.test(imageJs) && /toBlob/.test(imageJs));
check('管理端上传经云函数 admin.uploadImage 且展示预览与大小',
  /uploadImage:\s*uploadImage/.test(commonJs) && /MPSImage\.compressImage/.test(commonJs) &&
  /call\('fn_admin',\s*'admin\.uploadImage'/.test(commonJs) && /showImagePreview/.test(pageJs));
check('云函数 admin.uploadImage 强校验 ≤256KB 并上传云存储',
  /'admin\.uploadImage':\s*uploadImage/.test(adminJs) &&
  /ctx\.cloud\.uploadFile\(\{\s*cloudPath,\s*fileContent:/.test(adminJs) &&
  /storageBucket\(\) \+ '\/' \+ event\.dir/.test(adminJs) && /MAX_IMAGE_BYTES/.test(adminJs));
check('课程与弹窗上传页均使用 MPS.uploadImage 并移除假路径输入框',
  /MPS\.uploadImage\(file, 'courses'\)/.test(editHtml) &&
  /MPS\.uploadImage\(file, 'popup'\)/.test(popupHtml) &&
  /titleImageSize/.test(editHtml) && /titleImageSize/.test(popupHtml) &&
  !/id="titleImage"[^>]*placeholder/.test(editHtml + popupHtml));
check('标题图与弹窗标题图服务端 256KB 校验与内容检测链路',
  /assertTitleImage\(data\.titleImage, data\.titleImageSize\)/.test(adminJs) &&
  /assertTitleImage\(content\.titleImage, event\.titleImageSize\)/.test(adminJs) &&
  /auditPopupContent/.test(adminJs) && /content\.checkImage/.test(adminJs));

/* ---- 云函数入口 catch 作用域安全 ---- */
const scopedAction = FNS.map((fn) => 'cloudfunctions/' + fn + '/index.js').filter((f) => {
  const text = read(f);
  const catchBody = (text.match(/catch\s*\(err\)\s*\{([\s\S]*?)\}/) || [])[1] || '';
  const bareAction = /(^|[^\w.:])action(?!\s*:)/.test(catchBody);
  return bareAction && !/let action\s*=\s*'';\s*\n\s*try\s*\{/.test(text);
});
check('云函数入口 catch 引用 action 无块级作用域异常', scopedAction.length === 0, scopedAction.join(', '));

check('课程与团详情页渲染真实横向标题图',
  /<image[^>]*src="\{\{course\.titleImage\}\}"/.test(read('miniprogram/pages/course/detail.wxml')) &&
  /<image[^>]*src="\{\{group\.titleImage\}\}"/.test(read('miniprogram/pages/group/detail.wxml')));

/* ---- 输出 ---- */
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  if (!r.ok) console.log('  FAIL  ' + r.name + (r.detail ? ' — ' + r.detail : ''));
}
console.log('静态检查：' + (results.length - failed.length) + ' 通过 / ' + failed.length + ' 失败（共 ' + results.length + ' 项）');
if (failed.length) process.exitCode = 1;
