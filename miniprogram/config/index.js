/**
 * 端侧占位配置（实施原则 3、S0.1）
 * 真实值见 docs/env-config.md；禁止在此写死 AppID、商户号、密钥与模板 ID。
 * D-02：端侧零直连，身份不由端侧提交。
 */
module.exports = {
  // 云开发环境 ID（云函数 V2 / PG 模式，见 docs/env-config.md）
  cloudEnv: 'panicky-ptarmigan-d7dr290e0c7ee8',
  // 《小程序用户隐私保护指引》版本（Q-17、D-18）
  guideVersion: 'v1.3',
  // 5 类订阅消息模板 ID 占位（FR-M5-02、S-01）
  templateIds: {
    enrollSuccess: 'TPL_ENROLL_SUCCESS_PLACEHOLDER',
    leaderGroupCreated: 'TPL_LEADER_GROUP_CREATED_PLACEHOLDER',
    friendJoined: 'TPL_FRIEND_JOINED_PLACEHOLDER',
    groupFormed: 'TPL_GROUP_FORMED_PLACEHOLDER',
    groupRefund: 'TPL_GROUP_REFUND_PLACEHOLDER'
  },
  // 与 prototypes/js/common.js 的 LOCK_MS / TIMEOUT_MS 对齐（5.6、IX-14）
  inflightLockMs: 800,
  inflightTimeoutMs: 10000,
  // 内容长图约束（Q-19、IX-14）
  maxLongImages: 6,
  maxLongImageBytes: 256 * 1024
};
