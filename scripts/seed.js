/**
 * 开发/测试环境样例数据（7.3、S1.2）
 * 禁止写入生产环境；种子数据不含真实手机号与 openid；金额单位为分、时间为服务器时间。
 * 用法：MPS_ENV=test node scripts/seed.js [--dry-run]
 */
const SAMPLE = {
  course: {
    title: '示例课程（测试环境）',
    status: 0,
    enrollPrice: 128000,
    groupPrice: 98000,
    groupEnabled: true,
    groupSize: 2,
    durationHours: 48,
    publicJoinEnabled: false,
    offlinePayEnabled: false,
    titleImage: 'cloud://PLACEHOLDER/courses/title-banner-sample.jpg',
    images: []
  },
  popup: {
    status: 0,
    title: '示例弹窗（测试环境）',
    rule: '原价 ¥1280.00；团购价 ¥980.00，2 人成团（含团长），48 小时有效；到期未成团原路退款。'
  }
};

async function main(dryRun) {
  const env = process.env.MPS_ENV || '';
  if (env !== 'test' && env !== 'dev') {
    throw new Error('seed.js 仅允许 MPS_ENV=test 或 dev，禁止写入生产环境');
  }
  if (dryRun) {
    console.log(JSON.stringify(SAMPLE, null, 2));
    return SAMPLE;
  }
  const cloud = require('wx-server-sdk');
  cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
  const db = cloud.database();
  const now = db.serverDate();
  await db.collection('courses').add({ data: Object.assign({ createdAt: now }, SAMPLE.course) });
  await db.collection('popup_config').add({ data: Object.assign({ createdAt: now }, SAMPLE.popup) });
  return SAMPLE;
}

if (require.main === module) {
  main(process.argv.includes('--dry-run')).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}

module.exports = { SAMPLE, main };
