/**
 * 云函数共享层统一出口（S1.3）
 * 由 scripts/sync-common.js 复制到各 fn_* 目录的 common/ 后上传（实施原则 4）。
 */
module.exports = Object.assign(
  {},
  require('./errors'),
  require('./context'),
  require('./auth'),
  require('./transaction'),
  require('./idempotency'),
  require('./seq'),
  require('./pagination'),
  require('./mask'),
  require('./crypto'),
  require('./ratelimit'),
  require('./logs'),
  require('./openapi')
);
