# 外部参数占位清单（S0.1~S0.4 / 签字件第三节）

- 状态：**云开发环境 ID 已补齐；其余参数仍为占位**。依据《决策门确认签字件》第三节「不影响先行编码（可用占位配置与环境变量）」先行编码。
- 口径：真实值一律走云函数环境变量或本仓库内的占位配置，不写死在业务代码里；联调/提审节点前替换并复核（实施原则 3、计划第九章第 2 条）。

| 参数 | 占位值 / 配置键 | 存放位置 | 必须补齐的节点 |
| --- | --- | --- | --- |
| 小程序 AppID | `wx3526850525be1919` | `project.config.json` → `appid` | 已补齐 |
| 云开发环境 ID | `panicky-ptarmigan-d7dr290e0c7ee8` | `miniprogram/config/index.js`、`admin/assets/common.js` | 已补齐 |
| 云支付商户号 | `MCH_ID_PLACEHOLDER` / `MPS_MCH_ID` | 云函数环境变量（fn_order） | S2.3 `order.createEnroll`、云支付回调 |
| 云支付回调地址 | 指向 `fn_order.order.payCallback` | 云开发控制台 / 环境变量 | S0.2、S2.3 |
| 内容安全异步检测回调地址 | 指向 `fn_content.content.checkCallback` | 云开发控制台 / fn_content `config.json` | S0.3、S1.6 联调 |
| 订阅消息模板 ID（5 类） | `TPL_*_PLACEHOLDER` / `MPS_TPL_*` | `miniprogram/config/index.js`、fn_notify 环境变量 | S2.6 `notify.send` |
| 手机号信封加密密钥（AES-256-GCM） | `MPS_PHONE_ENC_KEY`（32 字节 base64） | fn_user / common 环境变量 | S1.4 一键注册真机联调 |
| 手机号 HMAC 摘要密钥 | `MPS_PHONE_HASH_KEY` | fn_user / common 环境变量 | S1.4 一键注册真机联调 |
| admin token 签名密钥 | `MPS_ADMIN_TOKEN_KEY` | fn_admin 环境变量 | S1.7 OP-01 登录联调 |
| 告警接收人 | `MPS_ALERT_RECEIVER` | fn_timer / fn_notify 环境变量 | S3.3 定时任务与告警 |
| 限流阈值（可选） | `MPS_RATE_MAX`（默认 20）、`MPS_SHARE_MAX`（默认 20） | fn_order / fn_code 环境变量 | S3.4 风控联调 |
| 管理端初始账号（运营/管理员） | 不落仓库，机构初始化 `op_admins` | 云开发控制台 / `scripts/seed.js`（仅测试环境） | S0.4 |
| 企业主体认证、教育培训类目、微信认证 | 待机构办理 | 微信公众平台 | DG-03、S0.1、S4.5 |
| 《小程序用户隐私保护指引》v1.3 配置 | 待配置 | 微信公众平台 | S0.3、S4.5 |
| 客服会话组件 | 待开通 | 微信公众平台 | S0.3、P-13 联调 |
| 静态网站托管与云存储目录 | `courses/`、`avatars/`、`popup/`、`qrcode/` | 云开发控制台 | S0.2、S2.4 管理端部署 |
| PG 云存储桶名 | `MPS_STORAGE_BUCKET`（默认 `default`） | fn_admin 环境变量 | PG 模式下 `cloudPath` 第一段须为先创建的 Bucket；桶内再分 `courses/`、`popup/` 目录，需配置 `storage.objects` 读 RLS 供小程序展示图片 |
| 云函数 V2 环境级 API Key | `CLOUDBASE_APIKEY`（控制台「API Key 设置」自动注入） | 9 个云函数环境变量 | 部署后必配，否则数据库/存储报缺密钥 |
| 云调用账号级密钥 | `TCB_SECRET_ID`、`TCB_SECRET_KEY` | fn_user / fn_content / fn_notify / fn_code 环境变量 | 云调用联调前（`cloudfunctions/common/openapi.js`） |
| PG Document 插件 | `pgdoc` | 云开发控制台 → 数据库 → Document 编辑器 | 首次部署前启用，使文档型 SDK 调用方式不变 |

## 云函数 V2 部署口径

当前环境为 **PostgreSQL 底座 + 云函数 V2**（微信开发者工具的 V1 上传接口会返回 `ResourceNotFound.Namespace`）：

- 部署走云开发平台（https://tcb.cloud.tencent.com/dev#/scf）或 `tcb fn deploy`，运行环境选 **Node.js 24**；仓库根目录 `cloudbaserc.json` 已声明 9 个函数的 `Nodejs24.11` 配置，执行 `npm i -g @cloudbase/cli@latest && tcb login && tcb fn deploy --all -e panicky-ptarmigan-d7dr290e0c7ee8 --yes` 即可；9 个 `fn_*/package.json` 已锁定 `wx-server-sdk@5.0.1-beta.2`（依赖 `@cloudbase/node-sdk@4.2.2`）。
- 每个函数开启「API Key 设置」注入 `CLOUDBASE_APIKEY`；4 个用到 `cloud.openapi.*` 的函数另配账号级 `TCB_SECRET_ID` / `TCB_SECRET_KEY`，由 `common.createOpenapi` 构造云调用实例。
- V2 不支持定时触发器：`fn_timer/config.json` 的 `triggers` 已置空，改由外部每 5 分钟调用 `timer.scanExpire` / `timer.scanActivity` / `timer.reconcile`（`actions.js` 的 `acquireTask` 保证 5 分钟窗口幂等）。

**替换纪律**：改占位值时同步复核 `miniprogram/config/index.js`、`admin/assets/common.js`、9 份 `cloudfunctions/fn_*/config.json` 与 `docs/api.md` 的接口契约；`scripts/seed.js` 禁止写入生产环境。
