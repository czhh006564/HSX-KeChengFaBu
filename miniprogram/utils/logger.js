/**
 * 全站交互控制台留痕（S1.1）
 * 通过包装全局 Page / Component 与常用 wx 导航接口，使每个页面生命周期、
 * 点击事件、组件事件、表单输入、云调用与导航反馈都有 [交互] / [云调用] 控制台输出。
 * 敏感字段（phoneCode 等）在输出中脱敏，不打印明文手机号。
 */
const SENSITIVE_KEY = /(^|_)phone($|_)|phoneCode|manualPhone|phoneNumber|purePhoneNumber|password|openid/i;
const LIFECYCLE = /^(onLoad|onShow|onReady|onHide|onUnload|onReachBottom|onPullDownRefresh|onShareAppMessage|onShareTimeline|created|attached|ready|moved|detached)$/;
const MAX_DEPTH = 3;
const installed = { value: false };

function safe(value, depth) {
  const level = depth || 0;
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return value.length > 240 ? value.slice(0, 240) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'function') return value;
  if (level >= MAX_DEPTH) return '[object]';
  if (Array.isArray(value)) {
    const head = value.slice(0, 12).map((item) => safe(item, level + 1));
    if (value.length > 12) head.push('…共 ' + value.length + ' 项');
    return head;
  }
  if (typeof value === 'object') {
    const out = {};
    Object.keys(value).slice(0, 24).forEach((key) => {
      out[key] = SENSITIVE_KEY.test(key) ? '[已脱敏]' : safe(value[key], level + 1);
    });
    return out;
  }
  return String(value);
}

function eventSummary(args) {
  const first = args && args[0];
  if (!first || typeof first !== 'object') return safe(args, 0);
  const out = {};
  if (first.type) out.type = first.type;
  if (first.currentTarget && first.currentTarget.dataset) out.dataset = safe(first.currentTarget.dataset, 0);
  if (first.target && first.target.dataset && first.target.dataset !== first.currentTarget.dataset) {
    out.targetDataset = safe(first.target.dataset, 0);
  }
  if (first.detail !== undefined) out.detail = safe(first.detail, 0);
  if (first.value !== undefined) out.value = safe(first.value, 0);
  return Object.keys(out).length ? out : safe(first, 0);
}

function logInteraction(scope, method, args) {
  const isLife = LIFECYCLE.test(method);
  console.log((isLife ? '[生命周期]' : '[交互]') + ' ' + scope + ' → ' + method,
    isLife ? safe(args && args[0], 0) : eventSummary(args));
}

function logCloud(name, action, body, out, mode) {
  const target = name + '.' + action;
  console.log('[云调用] ' + target + ' 请求' + (mode ? '（' + mode + '）' : ''), safe(body, 0));
  console.log('[云调用] ' + target + ' 响应 ' + out.code, out.code === 'OK' ? safe(out.data, 0) : out.message);
}

function logToast(title, icon) {
  console.log('[提示] ' + (icon || 'none') + '：' + title);
}

function logNavigation(type, options) {
  console.log('[导航] ' + type, safe(options, 0));
}

function patchWx(wx) {
  if (!wx || typeof wx !== 'object') return;
  const navMethods = ['navigateTo', 'redirectTo', 'switchTab', 'reLaunch', 'navigateBack'];
  navMethods.forEach((key) => {
    if (typeof wx[key] !== 'function' || wx[key].__traced) return;
    const origin = wx[key];
    const wrapped = function (options) {
      logNavigation(key, options);
      return origin.apply(this, arguments);
    };
    wrapped.__traced = true;
    try { wx[key] = wrapped; } catch (err) { console.warn('[留痕] 无法包装 wx.' + key, err); }
  });
  if (typeof wx.showToast === 'function' && !wx.showToast.__traced) {
    const origin = wx.showToast;
    const wrapped = function (options) {
      logToast(options && options.title, options && options.icon);
      return origin.apply(this, arguments);
    };
    wrapped.__traced = true;
    try { wx.showToast = wrapped; } catch (err) { console.warn('[留痕] 无法包装 wx.showToast', err); }
  }
  // H5 预览不支持微信客户端开放能力：以可留痕的空实现避免阻塞演示流程
  const isH5 = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (isH5) {
    if (typeof wx.requestPayment === 'function' && !wx.requestPayment.__traced) {
      const wrapped = function (options) {
        console.log('[开放能力·H5预览] wx.requestPayment 模拟成功', safe(options, 0));
        return Promise.resolve({ errMsg: 'requestPayment:ok (preview mock)' });
      };
      wrapped.__traced = true;
      try { wx.requestPayment = wrapped; } catch (err) { console.warn('[留痕] 无法包装 wx.requestPayment', err); }
    }
    if (typeof wx.requestSubscribeMessage === 'function' && !wx.requestSubscribeMessage.__traced) {
      const wrapped = function (options) {
        console.log('[开放能力·H5预览] wx.requestSubscribeMessage 模拟成功', safe(options, 0));
        return Promise.resolve({ errMsg: 'requestSubscribeMessage:ok (preview mock)' });
      };
      wrapped.__traced = true;
      try { wx.requestSubscribeMessage = wrapped; } catch (err) { console.warn('[留痕] 无法包装 wx.requestSubscribeMessage', err); }
    }
  }
}

function wrapFunctions(target, scope, tag, dynamicScope) {
  if (!target || typeof target !== 'object') return;
  Object.keys(target).forEach((key) => {
    if (typeof target[key] !== 'function') return;
    const fn = target[key];
    target[key] = function () {
      const isLife = LIFECYCLE.test(key);
      const label = dynamicScope && this && this.route ? 'Page:' + this.route : scope;
      console.log((tag || (isLife ? '[生命周期]' : '[交互]')) + ' ' + label + ' → ' + key,
        isLife ? safe(arguments[0], 0) : eventSummary(arguments));
      return fn.apply(this, arguments);
    };
  });
}

function install() {
  if (installed.value) return;
  installed.value = true;
  const g = typeof globalThis !== 'undefined' ? globalThis : (typeof global !== 'undefined' ? global : window);
  if (!g) return;

  if (typeof g.Page === 'function') {
    const originPage = g.Page;
    try {
      g.Page = function (config) {
        if (!config || typeof config !== 'object') return originPage.apply(this, arguments);
        const wrapped = Object.assign({}, config);
        wrapFunctions(wrapped, 'Page:' + (config.route || 'unknown'), null, true);
        return originPage.call(this, wrapped);
      };
    } catch (err) { console.warn('[留痕] 无法包装全局 Page', err); }
  }
  if (typeof g.Component === 'function') {
    const originComponent = g.Component;
    try {
      g.Component = function (config) {
        if (!config || typeof config !== 'object') return originComponent.apply(this, arguments);
        const wrapped = Object.assign({}, config);
        const name = 'Component:' + ((config.options && config.options.name) || 'anonymous');
        wrapFunctions(wrapped.methods, name, '[组件交互]');
        wrapFunctions(wrapped.lifetimes, name, '[组件生命周期]');
        wrapFunctions(wrapped.pageLifetimes, name, '[组件生命周期]');
        return originComponent.call(this, wrapped);
      };
    } catch (err) { console.warn('[留痕] 无法包装全局 Component', err); }
  }
  patchWx(typeof wx !== 'undefined' ? wx : null);
  console.log('[启动] 交互控制台留痕已开启；H5 预览模式：' + (typeof window !== 'undefined' && typeof document !== 'undefined'));
}

module.exports = { install, safe, logInteraction, logCloud, logToast, logNavigation, patchWx };
