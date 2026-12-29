# 测试与技术验收报告（9.1 / 9.3 / 9.5 归档）

- 状态：**本地可自动验证部分全部通过；云端端到端、并发压测、合规签字与提审均待执行**。
- 顺序纪律：9.1 → 9.3 → 9.2 签字 → 9.4 → 9.5；本文件不作为 9.2 签字件。

## 一、本地验证结果

```bash
node --test tests/*.test.js     # 17/17 通过
node scripts/check-static.js   # 60/60 通过
node scripts/db-init.js --dry-run
node scripts/sync-common.js --dry-run
MPS_ENV=test node scripts/seed.js --dry-run
```

单测覆盖：统一错误码与响应、OPENID 身份边界、事务回滚、幂等键、4 类编号与 `id_seq` 原子自增、游标分页与 16M 出包、三类脱敏、AES-256-GCM 信封加密与 `phoneHash`、限流时间窗与 `risk_log`、180 天留存与到期清理、token 签名与角色门禁、18 集合与索引清单、课程快照与参数强校验、团详情快照、定时器 5 分钟重入幂等、S2/S3 接口导出完整性。

静态检查覆盖：全部 JS 与管理端内联脚本语法、AC-T02 端侧零直连与身份入参、AC-T05 9 份 `config.json` 与 7.1 一致、AC-T06 加密脱敏留存、`app.json` 15 页且无原生 tabBar、15 页四件套与三 Tab 组件、5 个公共组件、表 6-7 索引、公共层同步副本一致性、表 7-2 接口全量覆盖（9 个云函数）、管理端 9 页、WXML 标签与属性合法性、AC-T03/T04/T07/T08/T09、AC-F10、7.2 双入口、S3.3/S3.4/S3.5/S4.1 落地项，以及内容安全异步回调入口承接、管理端跨云函数 token 携带、管理员补跑与降级入口。

## 二、9.1 功能验收（8 条端到端闭环）

| 闭环 | 代码就绪 | 云端执行 |
| --- | --- | --- |
| 直接报名缴费 | `order.createEnroll` → `wx.requestPayment` → `order.payCallback` → `enrollments` | 待执行 |
| 团课（好友 / 非好友 / 公开列表 / 小程序码） | `createGroup`/`joinGroup`/`group.publicList`/`scene.resolve` + `code.get` | 待执行 |
| 线下缴费 | `admin.confirmOffline` → `order.confirmOffline` → `settleOrder` 幂等 | 待执行 |
| 到期退款 | `timer.scanExpire` 逐笔原路退款 + `refund_log`/`notify_log` | 待执行 |
| 一键注册 | P-02/P-08 门禁 → `user.quickRegister` → 恢复原动作 | 待执行 |
| 弹窗 | `course.popup` 仅 P-01、唯一生效发布、下架联动 | 待执行 |
| 订阅消息 | 5 类事件、次数扣减、有限重试、P-05 双触发点 | 待执行 |
| 账号注销 | `user.delete` 阻断条件与 6.5 删除范围 | 待执行 |

另需核查 A-07 交叉引用表（`docs/cross-ref.md`）与 A-08 排除清单（`docs/compliance-check.md`），5.4 禁止清单为零。

## 三、9.3 技术验收（AC-T01~T09）

| 编号 | 本地证据 | 云端压测 / 边界 |
| --- | --- | --- |
| AC-T01 并发与边界 | 幂等键与事务回滚单测、限流窗口单测 | 重复支付/退款回调、重复线下确认、并发参团与名额 |
| AC-T02 端侧零直连 | 静态检查 + `context` 单测 | 云端核查 18 集合权限与管理端 token 校验 |
| AC-T03 游标分页 | `paginate`、`assertPayloadSize` 单测 | 深分页无遗漏、单次出包 ≤16M |
| AC-T04 幂等事务 | AC-T04 静态检查、`settleOrder` 单一实现 | 重复回调与并发成团 |
| AC-T05 config.json | 9 份逐项静态检查 | — |
| AC-T06 脱敏加密 | 加密/脱敏/留存单测 + 静态检查 | — |
| AC-T07 内容安全 | AC-T07 静态检查、复核状态机 | `msgSecCheck`/`imgSecCheck`/`mediaCheckAsync` 云调用与异步回调 |
| AC-T08 弹窗唯一生效 | 稀疏唯一索引与唯一生效事务检查 | 并发发布仅一条生效 |
| AC-T09 一键注册安全 | AC-T09 静态检查 + 加密单测 | `phoneCode` 一次性、重复提交 |

另需核验：9 份 `config.json` 的 timeout ≤60s、triggers ≤10、云函数 <60s、定时任务重复触发幂等、代码包容量与环境变量 ≤4KB。

## 四、未完成事项（阻塞 9.4 / 9.5）

1. 真实外部参数与资质（`docs/env-config.md` 占位清单）：AppID、云环境 ID、商户号与云支付、5 类模板 ID、内容安全异步回调地址、客服会话组件、指引 v1.3、`op_admins` 初始账号、加密与 token 密钥。
2. 云端数据库：18 集合创建、`scripts/db-indexes.json` 导入 10 唯一 + 15 普通索引、权限设「仅管理端可读写」。
3. 部署：9 个云函数（`common/` 已同步）、`admin/` 静态托管与路径重写、云存储目录 `courses/ avatars/ popup/ qrcode/`。
4. S0.5 最小版本提审（现 P-01/P-02/P-14 与 `fn_course`/`fn_code` 代码已具备）。
5. 9.1 八条闭环、9.3 压测、9.2 产品 + 合规逐项签字、9.4 前置检查、9.5 交付归档。
