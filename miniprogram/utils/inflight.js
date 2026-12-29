/**
 * 单飞防抖（S1.1、5.6、IX-14）：复刻 prototypes/js/common.js 的 LOCK_MS=800 / TIMEOUT_MS=10000。
 * 800ms 内重复点击丢弃，最长等待 10s；切后台 / 页面卸载释放锁并刷新服务端快照。
 */
const config = require('../config/index');

function createInflight() {
  let inFlight = false;
  let lastClickAt = 0;
  let timer = null;

  function release() {
    inFlight = false;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  /** @returns {boolean} 是否允许发起本次请求 */
  function acquire(now) {
    const ts = typeof now === 'number' ? now : Date.now();
    if (inFlight || ts - lastClickAt < config.inflightLockMs) return false;
    inFlight = true;
    lastClickAt = ts;
    timer = setTimeout(release, config.inflightTimeoutMs);
    return true;
  }

  return { acquire, release, isLocked: () => inFlight };
}

module.exports = { createInflight };
