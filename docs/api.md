# 接口契约与统一错误码（S1.3 / S1.10）

- 返回格式：所有云函数返回 `{ code, message, data }`，`code` 为字符串枚举。
- **口径裁定**：需求文档 2.3 示例为 `{code, data}`，实施计划 S1.1 要求三字段；采用三字段 + 字符串枚举。端侧 `miniprogram/utils/cloud.js` 按 `code` 映射中文 Toast（约 2.5s），**不展示服务端 `message`**（5.5 / 5.6.3）。
- 调用方式：端侧唯一入口 `wx.cloud.callFunction({ name, data: { action, ...业务参数 } })`；身份取 `cloud.getWXContext().OPENID`，`common/context.js` 对 `openid/_openid/phone/phoneEnc/...` 入参一律抛 `INVALID_PARAM`（D-02、AC-T02）。
- 管理端经 Web SDK 匿名登录后，业务请求带 `token` 由 `fn_admin` 校验（DG-05、Q-12）。

## 统一错误码（自行定义、待复核）

| code | 端侧文案 | 语义 |
| --- | --- | --- |
| `OK` | — | 成功 |
| `NO_IDENTITY` | 身份核验失败，请重新进入小程序 | 上下文缺 OPENID |
| `INVALID_PARAM` | 提交的信息有误，请检查后重试 | 参数不合法或携带客户端身份参数 |
| `NO_PERMISSION` | 暂无操作权限 | token / 角色 / scene 归属校验失败 |
| `NOT_FOUND` | 内容不存在或已下架 | 对象不存在 |
| `COURSE_OFFLINE` | 课程未发布或已下架 | courses.status ≠ 2 |
| `COURSE_ENDED` | 报名时段已结束 | 报名时段结束 |
| `QUOTA_FULL` | 名额已满，暂不可报名或发起团课 | 名额不足 |
| `ALREADY_JOINED` | 你已参与该团 | 重复参团 |
| `GROUP_EXPIRED` | 团已到期 | 团到期 |
| `PAY_TIMEOUT` | 支付超时，请重试 | 支付超时 |
| `REFUNDING` | 退款处理中 | 退款中 |
| `OFFLINE_PENDING` | 线下缴费待机构确认 | 线下待确认 |
| `DELETE_BLOCKED` | 存在未完结订单或进行中团，暂不可注销 | 注销阻断 |
| `PHONE_CONFLICT` | 该手机号已被其他账号使用，请联系客服 | phoneHash 被他人占用 |
| `PHONE_DENIED` | 已取消授权，可继续浏览 | 拒绝手机号授权 |
| `RATE_LIMITED` | 操作过于频繁，请稍后再试 | 命中限流窗口 |
| `CONTENT_REJECTED` | 内容检测未通过，请修改后重试 | 检测/复核未通过 |
| `ACTION_NOT_IMPLEMENTED` | 该功能尚未开放 | 阶段一未实现的 action 统一返回，**不写假数据** |
| `INTERNAL_ERROR` | 服务暂时不可用，请稍后重试 | 未知异常（不泄露细节） |
| `NETWORK_ERROR` | 网络连接失败，请检查网络后重试 | 端侧调用异常 |

## 全量接口清单（表 7-2，S1~S4 已落地）

| 接口 | 入参 | 出参要点 | 权限 |
| --- | --- | --- | --- |
| `user.login` | 无身份入参 | openid、registered、profile、privacy | 访客/用户 |
| `user.identityCheck` | 无身份入参 | registered、profile、指引版本、授权状态 | 访客/用户 |
| `user.quickRegister` | `phoneCode`、`nickname`、`guideVersion` | registered、phoneMasked（不回明文） | 访客 |
| `user.getProfile` / `user.updateProfile` | — / `nickname`、`avatar` | 资料 / 更新结果 | 用户 |
| `user.getPrivacySetting` / `user.authorizePrivacy` | `guideVersion` / `items`、`purposes` | 授权状态 / 结果 | 用户 |
| `user.delete` | `confirm` | 注销结果与删除范围 | 用户 |
| `scene.create` | `bizType`(course/group)、`bizId` | 16 位 scene、expireAt | 用户 |
| `scene.resolve` | `scene` | valid、bizType、bizId、status | 访客/系统 |
| `code.get` | `scene`、`page` | 小程序码 fileID（复用） | 用户/运营 |
| `content.checkText` / `checkImage` / `checkCallback` | 文本 / fileID / 异步结果 | content_audit.status 0~4 | 运营/系统 |
| `content.publish` / `offline` / `auditLog` | `targetType`(course/popup)、`targetId` / 查询条件 | 发布 / 下架 / 审核日志（仅管理员） | 运营/管理员 |
| `admin.login` | `account`、`password` | token、exp、role、accountMasked | 运营 |
| `admin.popupUpsert` / `popupList` | 内容数据字段 / 游标分页 | configId、status / 列表 | 运营/管理员 |
| `admin.popupPublish` | `configId`、`idempotencyKey` | 唯一生效结果 | 运营/管理员 |
| `admin.popupOffline` | `configId` | 下架结果 | 运营/管理员 |
| `admin.confirmOffline` | `orderNo`、`idempotencyKey` | 委托 `order.confirmOffline` 返回结果 | 运营/管理员 |
| `notify.subscribe` / `send` / `retry` | `templateId` / 事件与内容 / `notifyId` | 授权 / 发送 / 重试结果 | 用户/系统 |
| `course.popup` | **无业务入参** | 唯一生效弹窗 + 绑定课程价格/规则快照；无生效返回 `data:null` | 访客 |
| `course.list` / `detail` / `rule` | 游标分页 / `courseId` | 仅 status=2 且发布时间倒序、列表仅 `titleImage`；详情标题图置顶 + 长图有序 + 价格与规则快照 + `snapshot` 驱动按钮 | 访客/用户 |
| `order.createEnroll` | `courseId`、`payType`、`idempotencyKey` | `orderNo`、`amount`、支付参数（`wx.requestPayment` 使用）；线下返回 `offlinePending` | 用户 |
| `order.createGroup` | `courseId`、`payType`、`idempotencyKey` | `orderNo`、`groupId`、支付参数；团课参数快照到 `pg_groups` | 用户 |
| `order.joinGroup` | `groupId`、`payType`、`idempotencyKey`、`scene` | `orderNo`、支付参数；团员去重、金额取团实例快照 | 用户 |
| `order.payCallback` | 云支付回调报文（平台验签） | 金额校验 + `settleOrder` 幂等迁移，含团人数与成团判定 | 系统 |
| `order.confirmOffline` | `orderNo`、`idempotencyKey` | 48 小时内机构确认，委托同一 `settleOrder` 事务 | 运营/系统 |
| `order.list` / `detail` / `refund` / `refundCallback` | 游标 / `orderNo` / `orderNo`+`idempotencyKey` / 退款回调 | 本人订单 / 详情与售后入口 / 幂等退款 / 回调 | 用户/系统 |
| `order.reconcile` | `date` | 日切差异清单（已支付但缺报名记录） | 系统 |
| `group.detail` / `myList` / `records` | `groupId` / 游标 / 游标 | 成员姓氏+`**`（≤20，超出「等 N 人」）、服务端剩余时间、团课记录 | 访客/用户 |
| `group.publicList` / `form` | 游标 / `groupId`（内部） | 待成团未过期公开团按剩余时间升序 / 成团开课与内容载体 | 访客/用户、系统 |
| `admin.courseUpsert` / `courseList` | 课程配置对象 / 查询条件 | 强校验团课参数与长图、逐张检测留痕、草稿待复核 / 游标列表 | 运营 |
| `admin.popupList` / `popupUpsert` / `popupPublish` / `popupOffline` | 查询 / 内容数据 / `configId`+幂等键 / `configId` | 唯一生效事务（旧置 3 清空 `activeKey`、新置 2 写 `'active'`）、下架 | 运营/管理员 |
| `admin.orderList` / `groupList` / `dashboard` | 查询条件 / 查询条件 / — | 订单与团课记录查询（脱敏）/ 实时统计、成团率分母为团课发起数 | 运营/管理员 |
| `timer.scanExpire` / `scanActivity` / `reconcile` | 触发时间、`force`（管理员补跑） | 到期团逐笔原路退款幂等、线下 48 小时关闭不计数；课程/弹窗状态迁移与联动下架、180 天日志清理；委托 `order.reconcile` | 系统/管理员 |

**拒绝字段**：`course.popup` 与 `/popup/manage` 一律拒绝 `page`、`jumpUrl`、`triggerTiming`、`frequency`、`helperOpenid`、`reward`、`inviter`（D-16、D-17、表 6-6a）。

**补充动作**：`content.review`（人工复核，`approved`/`note`，写 `content_audit` status 3/4）为 S2.2 落实「检测 + 人工复核双通过」所需，不属表 7-2 编号清单，单独标注。

**云支付回调**：平台直接调用 `fn_order` 且不带 `action`；`fn_order/index.js` 依据 `outTradeNo` / `outRefundNo` 映射到 `order.payCallback` / `order.refundCallback`（7.3、S0.2）。回调地址指向 `fn_order.order.payCallback`，需在云开发控制台配置。

**内容安全异步回调**：`mediaCheckAsync` 的回调由平台直接调用 `fn_content` 且不带 `action`；`fn_content/index.js` 依据 `trace_id` / `traceId` 映射到 `content.checkCallback`（S0.3、7.3）。管理端所有跨云函数业务调用（含 `fn_content`、`fn_timer`、`fn_course`）均携带运营 `token` 由云函数内 `assertAdmin` 校验。

## 7.2 双入口单一实现

- `admin.confirmOffline` = token/角色鉴权 + 写 `op_logs` → 委托 `order.confirmOffline`；
- `timer.reconcile` → 委托 `order.reconcile`；
- `content.publish/offline(targetType=popup)` → 委托 `admin.popupPublish/popupOffline`，唯一生效事务只在 `fn_admin` 实现；
- `order.payCallback` 与 `order.confirmOffline` → 同一 `settleOrder` 事务与幂等逻辑，成团判定不重复实现；
- `admin.courseUpsert` 的逐张检测 → 委托 `fn_content`，不写第二套检测逻辑。

## 文档未给全、自行定义且待复核的规格

1. 统一错误码枚举表（本文件上表）。
2. `id_seq` 键名 `前缀_YYYYMMDD`、`value` 初值 0，日期戳按 UTC；见 `docs/db.md`。
3. 云函数 V2 不支持内置定时触发器：`fn_timer` 的 `timer.scanExpire` / `timer.scanActivity` / `timer.reconcile` 由外部每 5 分钟调用，`actions.js` 内 5 分钟窗口幂等；`fn_content` 异步检测回调地址在云开发控制台配置，指向 `content.checkCallback`。
4. `admin.login` 的 token 结构（HMAC-SHA256 签名、8 小时有效）与 `op_admins.passwordHash` 的 `salt:scryptHash` 格式。
