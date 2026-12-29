# 数据库说明（S1.2 / S1.10）

## 集合与权限

18 个集合（表 6-1）：`users`、`privacy_consent`、`courses`、`content_audit`、`popup_config`、`orders`、`enrollments`、`refund_log`、`pg_groups`、`group_members`、`group_records`、`subscriptions`、`notify_log`、`op_admins`、`op_logs`、`scene_map`、`id_seq`、`risk_log`。

**权限统一「仅管理端（云函数）可读写」**；云函数以管理端权限运行、安全规则对其不生效，应用层鉴权是唯一身份边界（D-02、AC-T02）。小程序端零直连；管理端 HTML 经 Web SDK 匿名登录仅获得调用资格。

初始化：`node scripts/db-init.js`（云函数环境或已装 `wx-server-sdk` 的 Node 环境），先打印计划用 `node scripts/db-init.js --dry-run`。

## 索引（表 6-7）

索引清单在 `scripts/db-indexes.json`，**10 项唯一 + 15 项普通**，单集合索引 ≤20。

唯一：`users._openid`、`users.phoneHash`、`scene_map.scene`、`group_members.groupId+openid`、`group_records.groupId`、`orders.orderNo`、`orders.idempotencyKey`、`enrollments.orderNo`、`refund_log.refundNo`、`popup_config.activeKey`（**稀疏唯一**，仅 `status=2` 写 `'active'`）。

普通：`courses.status/groupEnabled`、`pg_groups.expireAt/status/leaderOpenid`、`orders.payStatus/createdAt/groupId`、`enrollments.openid+status`、`content_audit.targetId/targetType+targetId`、`op_logs.createdAt`、`popup_config.status/courseId/endTime`。

> **口径说明**：`wx-server-sdk` 无「创建索引」API，因此需要把 `scripts/db-indexes.json` 在云开发控制台或用 `@cloudbase/manager-node` 导入后，索引才真正生效；`db-init.js` 只负责建集合与初始化 `id_seq`，不假装已建索引。集合权限亦在控制台统一设置。

## id_seq 与编号（自行定义、待复核）

- 4 类编号：`ENR`/`GRP`（orderNo）、`REC`（recordNo）、`RF`（refundNo），格式 `前缀 + YYYYMMDD + 4 位序列`（10.4.2 Q-05、签字件第四节）。
- `id_seq` 文档 `_id` 与 `name` 同名，格式 `前缀_YYYYMMDD`，`value` 初值 0；`cloudfunctions/common/seq.js` 用 `doc(name).update({ value: _.inc(1) })` 原子自增，当日首次使用时补建初值 1。日期戳按 **UTC** 取值（文档未给时区）。
- `scene` 不走 id_seq：由 `scene.create` 生成 16 位随机字母数字（≤32 可见字符、不含中文、不可枚举）。

## 关键字段定值（6.2、A-01/A-02/A-11）

- `users`：`_openid` 云函数写入须显式赋值；`phoneEnc`（AES-256-GCM 信封加密）、`phoneMasked`、`phoneHash`（HMAC-SHA256，唯一索引，仅去重与冲突校验）；不存明文。
- `courses.enrollPrice` 为原价即报名价（**分**），`groupPrice > 0 且 < enrollPrice`，`groupSize ≥2` 默认 2，`durationHours > 0` 默认 48，`publicJoinEnabled` 默认 false 且仅 `groupEnabled=true` 可开，`offlinePayEnabled`；`titleImage` 1 张，`images` 有序 1~6 张、单张 ≤256KB。
- `pg_groups.publicJoinEnabled` 随课程快照到团实例，开关变更不改写进行中团课快照（DG-08、A-11）——阶段一建模时一并落字段，避免二次迁移。
- `popup_config` 禁止字段：`page / jumpUrl / triggerTiming / frequency / helperOpenid / reward / inviter`。状态 0 草稿 / 1 待审核 / 2 已发布(生效) / 3 已下架 / 4 已结束。
- `content_audit.status`：0 检测中 / 1 检测通过 / 2 检测驳回 / 3 复核通过 / 4 复核驳回。
- 状态机：`courses` 0~4、`pg_groups` 0/1/2、`orders.payStatus` 0~3、`enrollments` 0~3、`group_records` 0/1（表 4-3）。状态迁移由云函数与服务器时间驱动，客户端只展示（D-01、4.3、7.2）。

## 事务边界（6.4）

`db.runTransaction`：报名下单、发起团课、参团、成团、线下收款确认、退款、**弹窗唯一生效**、**一键注册**。事务内操作较多，须控制 ≤60s 并设幂等键；`currentSize` 用事务或 `_.inc` 原子更新。

全部 8 类事务已落地：报名下单（`order.createEnroll`）、发起团课（`order.createGroup`）、参团（`order.joinGroup`）、成团与线下收款确认（统一 `fn_order.settleOrder`）、退款（`order.refund` 与 `timer.scanExpire`）、弹窗唯一生效（`admin.popupPublish`）、一键注册（`user.quickRegister`）、账号注销（`user.delete`）。`currentSize` 用 `_.inc` 原子更新，成团即开课并写 `group_records`（REC 编号），无模拟成团补位（A-04）。

## 状态迁移责任接口（表 4-3 落地）

| 集合 | 责任接口 |
| --- | --- |
| `courses.status` | `content.publish`（→2）、`content.offline`（→3）、`timer.scanActivity`（→4） |
| `orders.payStatus` | `order.payCallback` / `order.confirmOffline` → `settleOrder`（→1）、`order.refund` / `timer.scanExpire`（→2）、线下超时关闭（→3） |
| `enrollments.status` | `settleOrder`（→1）、退款（→2） |
| `pg_groups.status` | `settleOrder` 成团判定（→1）、`timer.scanExpire`（→2） |
| `group_records.status` | `content.offline` / `timer.scanActivity`（→1） |
| `popup_config.status` | `admin.popupPublish`（→2）、`admin.popupOffline` / `content.offline` / `timer.scanActivity`（→3/4） |
| `content_audit.status` | `content.checkText/checkImage/checkCallback`（0~2）、`content.review`（3/4） |

## 敏感数据与留存（6.5、Q-09、AC-T06）

`op_logs` / `notify_log` / `risk_log` 留存 180 天，账号中间掩码（`ops_z***`）、openid 掩码（`u_3f***a9`）、不记录学员姓名与手机号，不提供导出入口；`common/logs.js` 提供 `safeLogFields`、`writeOpLog`、`writeNotifyLog`、`cleanupExpiredLogs`；资金相关记录脱敏留存而非硬删。

## 测试数据（7.3）

`scripts/seed.js` 仅 `MPS_ENV=test|dev` 可用，禁写生产，样例数据不含真实手机号与 openid。每阶段末运行 `node --test tests/*.test.js` 与 `node scripts/check-static.js`。
