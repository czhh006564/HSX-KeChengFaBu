# A-07 需求—实现—用例—验收交叉引用表（S4.2 补齐）

- 编号纪律：D/FR/A/AC 与「云函数.接口名」各自唯一；编码注释以编号追踪（签字件第二节第 3 条）。
- 状态：**D / FR / A / AC ↔ 接口 ↔ 实现 ↔ 用例 ↔ 验收编号已全量填充**。本地可执行的验证为 `node --test tests/*.test.js`、`node scripts/check-static.js`；需真实云环境的端到端与压测项在 `docs/test-report.md` 标为「待云端执行」。

## 一、决策 / 需求 → 实现 → 验收 → 用例

| 编号 | 落地位置 | 关联接口 / 文件 | 验收 | 用例 |
| --- | --- | --- | --- | --- |
| D-01 | `common/seq.js`、`pagination.js`、`transaction.js`、`fn_order/actions.js` | 服务端权威、服务器时间、快照驱动 | AC-T01/T03/T04 | 事务回滚、编号序列、S2.1 快照、S3.2 团快照 |
| D-02 | `common/context.js`、`scripts/db-init.js`、`utils/cloud.js` | 全量接口 | AC-T02 | 身份入参拒绝、`node scripts/check-static.js` |
| D-04 / A-06 | `fn_content/actions.js`、`fn_admin.auditCourseContent`、`components/rule-disclosure/` | `content.checkText/checkImage/checkCallback/review/publish/offline/auditLog` | AC-C05/T07 | AC-T07 静态检查、复核状态机 |
| D-05 / A-03 | `fn_order/actions.js`、`pages/enroll/confirm.*` | `order.createEnroll/payCallback/confirmOffline/refund/reconcile` | AC-F02/F04/T04 | AC-T04 静态检查、幂等键单测 |
| D-06~D-08 / A-04 | `fn_order.settleOrder`、`fn_timer.scanExpire` | 团实例快照、成团判定、`group_records`、逐笔原路退款 | AC-F03/F04/T04 | 团快照单测、定时器重入幂等单测 |
| D-10 / D-18 / A-10 | `fn_user/actions.js`、`components/quick-register/`、`pages/course/detail.js`、`pages/group/detail.js` | `user.identityCheck`、`user.quickRegister` | AC-F09/C08/T09 | 信封加密、phoneHash、phoneFields、AC-T09 检查 |
| D-13 | `fn_code/actions.js`、`pages/code/landing.*`、`pages/group/detail.js` | `scene.create/resolve`、`code.get`、分享短码 | AC-F07/C02 | 16 位短码与 15 页白名单单测 |
| D-16 / D-17 / A-09 | `fn_course.course.popup`、`fn_admin.popupPublish`、`components/entry-popup/`、`admin/popup/manage.html` | 唯一生效事务与稀疏唯一索引 | AC-F08/C07/T08 | AC-T08 静态检查、弹窗留痕不纳入限流单测 |
| Q-01 | `styles/variables.wxss`、`common.wxss`、规则页 | 对齐 `prototypes/css/common.css` | AC-C05 | 静态检查（设计变量与 14px 规则块） |
| Q-02 / IX-14 | `components/tab-bar/`、`utils/inflight.js`、`course/detail.wxml` | 三 Tab 与单飞防抖、键盘/模态避让 | AC-F10 | AC-F10 静态检查 |
| Q-05 | `common/seq.js`、`scripts/db-init.js` | 4 类编号 `ENR/GRP/REC/RF` | AC-T03 | 编号格式与原子自增单测 |
| Q-09 / Q-14 | `common/mask.js`、`common/logs.js` | 脱敏与 180 天留存 | AC-T06 | 姓氏+**、20 人上限、掩码、留存、到期清理单测 |
| Q-11 / D-14 | `common/ratelimit.js`、`fn_order.rateLimit`、`fn_code.sceneCreate` | `risk_log`、`checkRateLimit`、分享降级 | AC-T01/F11 | 限流窗口与弹窗留痕单测 |
| Q-17 | `common/crypto.js`、`fn_user.quickRegister` | `phoneEnc`/`phoneMasked`/`phoneHash` | AC-T09 | AES-256-GCM 往返、phoneHash 稳定、不存明文单测 |
| FR-M1-01~07 | `fn_course/actions.js`、`fn_content`、`fn_admin.courseUpsert`、OP-02/03/04 | 课程发布审核与查询 | AC-F01/F08/C05/T07 | 参数强校验、快照、审核状态机 |
| FR-M2-01~04 | `fn_order/actions.js`、P-04/P-05/P-06/P-07 | 报名缴费与订单 | AC-F02/T04 | AC-T04 静态检查 |
| FR-M3-01~08 | `fn_order`、`fn_group`、`fn_code`、P-08/P-09/P-15 | 团课推广闭环 | AC-F03/F11/C01/C02/C03/C09/T01 | 团快照、短码、分享中性文案检查 |
| FR-M4-01~04 | `fn_user/actions.js`、P-10/P-11/P-12 | 用户与隐私 | AC-F09/C08/T09 | token/角色、加密、脱敏单测 |
| FR-M5-01/02 | `fn_notify/actions.js`、P-05 双触发点 | 5 类订阅事件 | AC-F06 | 事件映射 5 类单测 |
| FR-M6-01~06 | `fn_admin/actions.js`、`admin/` 9 页 | 管理端全量 | AC-F07/F08/T02 | token 与角色门禁单测 |
| FR-M7-01~05 | `fn_code`、`fn_timer`、`common/logs.js`、P-14 | 短码、定时任务、留存 | AC-F04/F07/T01/T06 | 定时器重入幂等、留存单测 |
| AC-T05 | `scripts/check-static.js`、9 份 `config.json` | timeout/triggers/openapi | AC-T05 | 9 份配置逐项静态检查 |
| AC-T06 | `scripts/check-static.js`、`tests/common.test.js` | `crypto.js`、`logs.js` | AC-T06 | 加密/脱敏/留存用例 |

## 二、验收编号 → 用例与验证方式（9.1 / 9.2 / 9.3）

| 验收 | 用例要点 | 本地验证 | 云端待验 |
| --- | --- | --- | --- |
| AC-F01 课程发布 | 名称/详情/标题图/长图逐张检测 + 复核 + 发布/下架 | AC-T07 静态检查、`validateCourse` 单测 | 9.1 端到端 |
| AC-F02 直接报名缴费 | 下单 → `wx.requestPayment` → 回调写 `enrollments` | AC-T04 静态检查 | 9.1 支付闭环 |
| AC-F03 团课 | 发起团/参团/成团开课/团课记录 | 团快照单测 | 9.1 好友/非好友/公开列表/码 |
| AC-F04 到期退款 | 5 分钟扫描、逐笔原路退款幂等、线下 48 小时关闭 | 定时器重入幂等单测 | 9.3 并发压测 |
| AC-F05 账号注销 | 阻断条件与删除范围 | 静态检查 | 9.1 闭环 |
| AC-F06 订阅消息 | 5 类事件、次数扣减、有限重试、双触发点 | 事件映射单测 | 9.1 闭环 |
| AC-F07 看板与限流 | 累计口径、成团率分母、弹窗最小可视、限流命中 | 静态检查 | 9.1 闭环 |
| AC-F08 弹窗 | 唯一生效、访客可读、课程下架联动 | AC-T08 静态检查 | 9.1 闭环 |
| AC-F09 一键注册 | 门禁 → 授权 → 恢复原动作、拒绝不阻断 | AC-T09 静态检查 | 9.1 闭环 |
| AC-F10 悬浮栏单飞 | 连点 5 次仅 1 次身份核验与 1 次交易请求 | AC-F10 静态检查 | 9.3 真机连点 |
| AC-F11 公开参团 | P-15 列表、非好友复用身份核验 | 团快照单测 | 9.1 闭环 |
| AC-C01~C09 | 业务合规判定逐项（表 9-2） | `docs/compliance-check.md` 自查 | **产品 + 合规签字（9.2）** |
| AC-T01 并发与边界 | 重复支付/退款回调、重复线下确认、并发参团 | 幂等键/事务回滚单测 | 9.3 压测 |
| AC-T02 端侧零直连 | 18 集合权限、OPENID、管理端 token | 静态检查 + `context` 单测 | 云端权限核查 |
| AC-T03 游标分页 | limit ≤100、无遗漏、单次出包 ≤16M | `paginate`/`assertPayloadSize` 单测 | 9.3 深分页 |
| AC-T04 幂等事务 | 回调/线下确认/成团/退款 | AC-T04 静态检查 | 9.3 重复回调压测 |
| AC-T05 config.json | timeout/triggers/openapi 与 7.1 一致 | 9 份逐项静态检查 | — |
| AC-T06 脱敏加密 | AES-256-GCM、180 天留存、注销范围 | 单测 + 静态检查 | — |
| AC-T07 内容安全 | 检测 + 人工复核 + 留痕 | AC-T07 静态检查 | 9.1 云调用 |
| AC-T08 弹窗唯一生效 | 并发下仅一条生效、访客可读快照 | 稀疏唯一索引检查 | 9.3 并发发布 |
| AC-T09 一键注册安全 | phoneCode 一次性、不缓存、信封加密 | AC-T09 静态检查 + 加密单测 | 9.3 重复提交 |

## 三、A 待办销项状态（10.2、10.4.4）

| 编号 | 状态 | 依据 |
| --- | --- | --- |
| A-01 | 已销项 | 课程为唯一内容对象，团课参数课程级承载；`order.createGroup/joinGroup` 团长团员同价快照 |
| A-02 | 已销项 | `fn_admin.validateCourse` 服务端强校验 `groupSize ≥2`、默认 48 小时、`groupPrice >0 且 < enrollPrice`，快照到 `pg_groups` |
| A-03 | 已销项 | 微信支付为主（`cloudPay.unifiedOrder` + `wx.requestPayment`），线下缴费按课程开启、机构确认后 `settleOrder` 权威生效 |
| A-04 | 已销项 | 成团即开课生成 `group_records`，`timer.scanExpire` 到期逐笔原路退款，无模拟成团补位 |
| A-05 | 已销项 | `admin/` 9 页 + Web SDK 匿名登录，`fn_admin` 内 token/角色校验；托管映射见 `docs/admin-guide.md` |
| A-06 | 已销项 | 逐张检测 + 人工复核 + 留痕；P-02/P-03/P-08 规则 14px 不折叠显著披露 |
| A-07 | 已销项 | 本文件补齐 D/FR/A/AC ↔ 接口 ↔ 用例 ↔ 验收编号 |
| A-08 | 已销项（代码层核查） | `docs/compliance-check.md` 排除清单逐项核查：无 V1.0 成员权益、公众号触点、实物发货物流、虚拟支付专用配置、私域营销监控、计奖归因与助力话术 |
| A-09 | 已销项 | `popup_config` 稀疏唯一索引、`admin.popupPublish` 唯一生效事务、`course.popup` 访客可读、OP-09 完整闭环与 `/popup/manage` 仅内容字段 |
| A-10 | 已销项 | `fn_user` 一键注册闭环 + 信封加密 + `phoneHash` 唯一索引 + 指引 v1.3；P-02/P-08 门禁与恢复原动作、拒绝不阻断 |
| A-11 | 已销项 | `publicJoinEnabled` 快照、`group.publicList` 服务端筛选按剩余时间升序、P-15 与转发/朋友圈/群/小程序码多入口进 P-08，不计奖 |

> 销项口径：以上为**代码实现与本地静态/单测验证据**；9.1 端到端、9.3 压测、9.2 合规签字仍需在真实云环境按 9.1 → 9.3 → 9.2 签字 → 9.4 → 9.5 顺序完成，见 `docs/test-report.md`。
