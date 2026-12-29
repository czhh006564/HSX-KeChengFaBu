/**
 * 游标分页（S1.3、4.3、8.1、AC-T03）
 * 单次 limit ≤100（默认 20）、单次出包 ≤16M；深分页基于 createdAt / _id 游标，禁止 skip + limit。
 */
const { AppError, CODES } = require('./errors');

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;

function normalizeLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.floor(n));
}

function encodeCursor(doc) {
  if (!doc) return '';
  const raw = JSON.stringify({ createdAt: doc.createdAt, _id: doc._id });
  const b64 = Buffer.from(raw, 'utf8').toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const b64 = String(cursor).replace(/-/g, '+').replace(/_/g, '/');
    const obj = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
    if (!obj || obj._id === undefined || obj.createdAt === undefined) return null;
    return obj;
  } catch (err) {
    return null;
  }
}

/** 复合游标条件：createdAt < c 或 (createdAt = c 且 _id < c._id)，desc 排序 */
function cursorWhere(cursor, db) {
  if (!cursor) return null;
  const c = db.command;
  if (c.or && c.and && c.eq && c.lt) {
    return c.or([
      { createdAt: c.lt(cursor.createdAt) },
      c.and({ createdAt: c.eq(cursor.createdAt) }, { _id: c.lt(cursor._id) })
    ]);
  }
  return { createdAt: c.lt(cursor.createdAt) };
}

function assertPayloadSize(data) {
  const bytes = Buffer.byteLength(JSON.stringify(data === undefined ? null : data), 'utf8');
  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new AppError(CODES.INVALID_PARAM, '单次出包超过 16M');
  }
  return bytes;
}

/** 纯函数：多取 1 条判断 hasMore，返回下一页游标 */
function paginate(items, limit) {
  const rows = Array.isArray(items) ? items : [];
  const size = normalizeLimit(limit);
  const hasMore = rows.length > size;
  const list = hasMore ? rows.slice(0, size) : rows;
  const last = list[list.length - 1];
  return { list, hasMore, nextCursor: hasMore && last ? encodeCursor(last) : '' };
}

module.exports = {
  DEFAULT_LIMIT, MAX_LIMIT, MAX_PAYLOAD_BYTES,
  normalizeLimit, encodeCursor, decodeCursor, cursorWhere, assertPayloadSize, paginate
};
