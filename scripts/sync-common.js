/**
 * 共享层同步（实施原则 4、S1.2）
 * cloudfunctions/common/ 由本脚本复制到各 fn_* 目录的 common/ 后上传，
 * 避免跨目录 require 导致云函数部署失败。
 * 用法：node scripts/sync-common.js [--dry-run]
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'cloudfunctions', 'common');
const FUNCTIONS = ['fn_user', 'fn_course', 'fn_order', 'fn_group', 'fn_notify', 'fn_content', 'fn_admin', 'fn_timer', 'fn_code'];

function sync(dryRun) {
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js'));
  const results = [];
  for (const fn of FUNCTIONS) {
    const dest = path.join(ROOT, 'cloudfunctions', fn, 'common');
    if (!dryRun) fs.mkdirSync(dest, { recursive: true });
    for (const file of files) {
      results.push({ fn, file });
      if (!dryRun) fs.copyFileSync(path.join(SRC, file), path.join(dest, file));
    }
  }
  return results;
}

if (require.main === module) {
  const dryRun = process.argv.includes('--dry-run');
  const result = sync(dryRun);
  console.log((dryRun ? '[dry-run] ' : '') + '同步 ' + result.length + ' 个文件到 ' + FUNCTIONS.length + ' 个云函数目录');
}

module.exports = { FUNCTIONS, sync };
