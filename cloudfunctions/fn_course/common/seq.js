/**
 * 4 类编号生成（S1.3、10.4.2 Q-05、签字件第四节、表 6-6）
 * 格式：前缀 + YYYYMMDD + 4 位序列，由 id_seq 的 _.inc 原子自增生成。
 * 前缀：ENR / GRP（orderNo）、REC（recordNo）、RF（refundNo）。
 * scene 另由 fn_code.scene.create 生成 16 位随机字母数字，不走 id_seq。
 * 说明：日期戳按 UTC 服务器时间取值（文档未给时区，自行定义、待复核，见 docs/db.md）。
 */
const { AppError, CODES } = require('./errors');

const PREFIXES = { enroll: 'ENR', group: 'GRP', record: 'REC', refund: 'RF' };

function dateStamp(now) {
  const d = now instanceof Date ? now : new Date(now === undefined ? Date.now() : now);
  if (Number.isNaN(d.getTime())) throw new AppError(CODES.INVALID_PARAM, '无效日期');
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function pad4(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 9999) {
    throw new AppError(CODES.INTERNAL_ERROR, '编号序列超出 4 位上限');
  }
  return String(n).padStart(4, '0');
}

function formatNumber(prefix, stamp, value) {
  if (!Object.values(PREFIXES).includes(prefix)) {
    throw new AppError(CODES.INVALID_PARAM, '未知编号前缀 ' + prefix);
  }
  if (!/^\d{8}$/.test(String(stamp))) throw new AppError(CODES.INVALID_PARAM, '日期戳格式错误');
  return prefix + stamp + pad4(value);
}

function seqName(prefix, stamp) {
  return prefix + '_' + stamp;
}

/** 原子自增并返回编号；db 可注入以便单测 */
async function nextNumber(db, prefix, now) {
  const stamp = dateStamp(now);
  if (!db || typeof db.collection !== 'function') throw new AppError(CODES.INTERNAL_ERROR, '缺少 db');
  const coll = db.collection('id_seq');
  const name = seqName(prefix, stamp);
  const inc = db.command.inc(1);
  // 定位当日序列文档：优先按 _id（db-init 预置口径），再按 name（PG 自动生成 _id 口径）
  async function findDocId() {
    const byId = await coll.doc(name).get().catch(() => null);
    if (byId && byId.data && byId.data.value !== undefined) return byId.data._id || name;
    if (typeof coll.where === 'function') {
      const byName = await coll.where({ name }).limit(1).get().catch(() => null);
      const row = byName && byName.data && byName.data[0];
      if (row && row._id) return row._id;
    }
    return '';
  }

  let id = await findDocId();
  if (!id) {
    // 首次使用：不强制指定 _id，兼容 PG 底座自动生成 _id；不支持时回退为命名文档
    const added = await coll.add({ data: { name, value: 0 } }).catch(() => null);
    id = added && added._id ? added._id : '';
    if (!id) {
      await coll.add({ data: { _id: name, name, value: 0 } });
      id = name;
    }
  }
  await coll.doc(id).update({ data: { value: inc } });
  const got = await coll.doc(id).get().catch(() => null);
  const value = got && got.data ? Number(got.data.value) : NaN;
  // PG 底座下 update 对不存在的文档可能静默无操作，兜底直接置 1
  if (Number.isInteger(value) && value >= 1) return formatNumber(prefix, stamp, value);
  await coll.doc(id).update({ data: { value: 1 } }).catch(() => {});
  return formatNumber(prefix, stamp, 1);
}

module.exports = { PREFIXES, dateStamp, pad4, formatNumber, seqName, nextNumber };
