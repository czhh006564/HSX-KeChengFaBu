/**
 * 事务封装（S1.3、4.3、6.4、D-01）
 * 统一走 db.runTransaction；异常原样上抛由入口 toResponse 兜底，事务自动回滚。
 * deps.db 可注入以便本地单测验证事务回滚契约。
 */
async function withTransaction(handler, deps) {
  const db = (deps && deps.db) || require('wx-server-sdk').database();
  if (typeof db.runTransaction !== 'function') {
    throw new Error('db.runTransaction 不可用');
  }
  return db.runTransaction(async (transaction) => handler(transaction, db));
}

module.exports = { withTransaction };
