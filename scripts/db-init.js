/**
 * 数据库初始化（S1.2、D-02、6.1、6.3、A-05、Q-05）
 * 创建 18 个集合并初始化 id_seq；权限统一「仅管理端（云函数）可读写」，端侧零直连（AC-T02）。
 *
 * 口径说明：wx-server-sdk 无「创建索引」API，索引只由 db-indexes.json 声明，
 * 需在云开发控制台 / @cloudbase/manager-node 导入后生效；集合权限亦在控制台统一设置。
 * 用法（云函数环境或已装 wx-server-sdk 的 Node 环境）：node scripts/db-init.js
 * 仅打印计划：node scripts/db-init.js --dry-run
 */
const COLLECTIONS = [
  'users', 'privacy_consent',
  'courses', 'content_audit', 'popup_config',
  'orders', 'enrollments', 'refund_log',
  'pg_groups', 'group_members', 'group_records',
  'subscriptions', 'notify_log',
  'op_admins', 'op_logs',
  'scene_map', 'id_seq', 'risk_log'
];

/** 4 类编号前缀（10.4.2 Q-05、签字件第四节） */
const NUMBER_PREFIXES = ['ENR', 'GRP', 'REC', 'RF'];
/** 权限定值：仅管理端（云函数）可读写 */
const PERMISSION = '仅管理端（云函数）可读写';

/**
 * id_seq 键名与初值（文档未给全，自行定义、待复核，见 docs/db.md）：
 * 按「前缀 + YYYYMMDD」分键，value 初值 0，由 _.inc 原子自增后取 4 位补零。
 */
function seqName(prefix, date) {
  return prefix + '_' + date;
}

function initialSeqDocs(date) {
  // _id 与 name 同名，便于 seq.js 用 doc(name).update({ value: _.inc(1) }) 原子自增
  return NUMBER_PREFIXES.map((prefix) => ({ _id: seqName(prefix, date), name: seqName(prefix, date), value: 0 }));
}

async function main(dryRun) {
  const indexes = require('./db-indexes.json');
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const plan = {
    collections: COLLECTIONS.slice(),
    permission: PERMISSION,
    idSeq: initialSeqDocs(date),
    uniqueIndexes: indexes.unique.length,
    normalIndexes: indexes.normal.length,
    indexManifest: 'scripts/db-indexes.json'
  };
  if (dryRun) {
    console.log(JSON.stringify(plan, null, 2));
    return plan;
  }

  // 延迟加载，便于本地 --check / 单测只取元数据
  const cloud = require('wx-server-sdk');
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
  const db = cloud.database();

  for (const name of COLLECTIONS) {
    try {
      await db.createCollection(name);
      console.log('[created] ' + name);
    } catch (err) {
      // 集合已存在时跳过，不覆盖既有数据
      console.log('[skip] ' + name + '（已存在或不可创建）');
    }
  }

  for (const doc of plan.idSeq) {
    const exists = await db.collection('id_seq').where({ name: doc.name }).count();
    if (exists.total === 0) {
      await db.collection('id_seq').add({ data: doc });
      console.log('[id_seq] ' + doc.name + ' = 0');
    }
  }
  console.log('索引清单需另行导入：scripts/db-indexes.json（' + indexes.unique.length + ' 唯一 / ' + indexes.normal.length + ' 普通）');
  return plan;
}

if (require.main === module) {
  main(process.argv.includes('--dry-run')).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { COLLECTIONS, NUMBER_PREFIXES, PERMISSION, seqName, initialSeqDocs, main };
