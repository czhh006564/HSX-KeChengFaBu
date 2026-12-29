/* ============================================================
   机构管理端公共脚本（S1.7/S1.8、A-05、DG-05）
   - 云开发 Web SDK 匿名登录，仅获得云函数调用资格
   - 运营 token 与角色由 fn_admin 在云函数内校验；失败写 op_logs
   - 统一 { code, message, data } 响应，不展示服务端原始错误
   - 云环境 ID 与 miniprogram/config/index.js 一致
   ============================================================ */
(function () {
  'use strict';

  var CONFIG = { env: 'panicky-ptarmigan-d7dr290e0c7ee8' };
  var TOKEN_KEY = 'mps_admin_token';
  var ROLE_KEY = 'mps_admin_role';
  var app = null;

  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.id = 'toast';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2500);
  }

  /** 初始化 Web SDK 并匿名登录（DG-05）；SDK 由页面 script 标签引入 */
  async function ready() {
    if (app) return app;
    if (!window.cloudbase) throw new Error('Web SDK 未加载');
    app = window.cloudbase.init({ env: CONFIG.env });
    var auth = app.auth({ persistence: 'session' });
    await auth.anonymousAuthProvider().signIn();
    return app;
  }

  function getToken() { return sessionStorage.getItem(TOKEN_KEY) || ''; }
  function getRole() { return sessionStorage.getItem(ROLE_KEY) || ''; }
  function setSession(token, role) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(ROLE_KEY, role);
    document.body.setAttribute('data-role', role);
  }
  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(ROLE_KEY);
  }

  /** 调用云函数；管理端所有业务请求必须带 token 由 fn_admin 校验 */
  async function call(fn, action, payload) {
    await ready();
    var data = Object.assign({ action: action }, payload || {});
    // fn_content / fn_timer 等云函数同样在内部校验运营 token，管理端所有业务调用都需携带
    var token = getToken();
    if (token && action !== 'admin.login') data.token = token;
    var res = await app.callFunction({ name: fn, data: data });
    var body = (res && res.result) || {};
    return { code: body.code || 'INTERNAL_ERROR', data: body.data === undefined ? null : body.data };
  }

  /** 未登录或角色不足时统一跳 /login（Q-12） */
  function requireRole(roles) {
    var token = getToken(), role = getRole();
    if (!token || (roles && roles.length && roles.indexOf(role) < 0)) {
      location.href = '/login';
      return false;
    }
    document.body.setAttribute('data-role', role);
    return true;
  }

  function setState(name) {
    document.body.setAttribute('data-state', name || 'default');
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var text = String(reader.result || '');
        resolve(text.indexOf(',') >= 0 ? text.slice(text.indexOf(',') + 1) : text);
      };
      reader.onerror = function () { reject(new Error('图片读取失败')); };
      reader.readAsDataURL(blob);
    });
  }

  /** 本地压缩后经云函数上传云存储；不开放 Web 匿名直写存储权限 */
  async function uploadImage(file, dir) {
    if (!window.MPSImage) throw new Error('图片压缩模块未加载');
    var compressed = await window.MPSImage.compressImage(file, window.MPSImage.MAX_BYTES);
    var base64 = await blobToBase64(compressed.blob);
    var res = await call('fn_admin', 'admin.uploadImage', {
      dir: dir,
      mime: compressed.blob.type || 'image/jpeg',
      name: file.name || '',
      data: base64
    });
    if (res.code !== 'OK') {
      var messages = window.MPSPage && window.MPSPage.MESSAGES;
      throw new Error((messages && messages[res.code]) || '图片上传失败，请重试');
    }
    return {
      fileID: res.data.fileID,
      size: res.data.size,
      cloudPath: res.data.cloudPath,
      name: file.name || '',
      previewUrl: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(compressed.blob) : ''
    };
  }

  window.MPS = {
    CONFIG: CONFIG, ready: ready, call: call, toast: toast, uploadImage: uploadImage,
    getToken: getToken, getRole: getRole, setSession: setSession, clearSession: clearSession,
    requireRole: requireRole, setState: setState
  };
})();
