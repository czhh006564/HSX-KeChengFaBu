# 联调排障手册（INTERNAL_ERROR 全接口失败）

> 现象：小程序所有云函数（`fn_course` / `fn_group` / `fn_user` …）都返回
> `INTERNAL_ERROR`，前端 console 显示 `服务暂时不可用，请稍后重试`；
> `errMsg=cloud.callFunction:ok`，即函数已部署并执行，但业务代码抛了未识别异常，
> 被入口 `catch` 兜底成 `INTERNAL_ERROR` 返回。

> 根因定位：三个函数都卡在**第一条数据库查询**（`db.collection(...).where(...).get()`），
> 且是不同集合，因此问题在**数据库访问层**，不在业务逻辑。按本手册顺序执行，
> 先拿到真实报错再对症处理，可一步定位。

---

## 第 0 步：先拿到真实报错（最快定位，强烈建议先做）

已改进 `cloudfunctions/common/errors.js` 的 `toResponse`：结构化输出 `err.code / err.errCode / err.message / err.requestId`
以及 `TCB_ENV / hasCLOUDBASE_APIKEY / hasWX_CONTEXT_KEYS` 等环境开关（SDK 的 `TcbError` 把这些字段放在对象属性上，
只打印 `err.stack` 会丢失关键诊断信息），并已 `node scripts/sync-common.js` 同步到 9 个 `fn_*/common/errors.js`。

**关键前提**：V2 环境用微信开发者工具上传云函数会报 `ResourceNotFound.Namespace`，
若没通过云开发平台或 `tcb fn deploy` 真正重新部署，云端运行的仍是旧代码，日志和改进都不会生效。

```powershell
# 1) 登录（浏览器授权一次，需在本机终端执行，沙箱内 reg.exe 被拦截）
tcb login

# 2) 全量重新部署（含日志改动）
tcb fn deploy --all -e panicky-ptarmigan-d7dr290e0c7ee8 --yes
```

可选加速：给 `fn_course` 加环境变量 `MPS_DEBUG=1` 后重新部署，诊断对象会直接出现在小程序控制台
`[云调用·原始返回] ... result=...` 中，无需再翻云端日志（联调后务必删掉该变量）。

回到微信开发者工具，点任意页面触发一次接口，然后：

- 打开云开发控制台 → 云函数 → 选中 `fn_course`（或 `fn_user`）→ 「日志」；
- 此时会打印一行 `[fn] INTERNAL_ERROR 原始异常: {"action":...,"env":...,"error":...}`，据此判断是下面 A/B/C 哪一种：

| 日志 `error.code` / 关键字 | 对应根因 | 处理 |
| --- | --- | --- |
| `-501001` / `MISSING_CREDENTIALS` / `Credentials missing` / `INVALID_CREDENTIALS` / `missing secretId or secretKey` / `hasCLOUDBASE_APIKEY:false` | 缺 `CLOUDBASE_APIKEY`（V2 不自动下发凭证） | 第 1 步 |
| `PERMISSION_DENIED` / `-502005 DATABASE_PERMISSION_DENIED` / `hasCLOUDBASE_APIKEY:true` 但仍拒绝 | API Key 选了 Publishable Key（匿名权限）或集合权限不对 | 第 1、2 步 |
| `collection ... not exists / 集合不存在` / `RESOURCE_NOT_FOUND` | 集合未初始化（PG 模式集合在 `pgdoc_data` schema） | 第 2 步 |
| `pgdoc / Document / 不支持文档型操作` | `pgdoc` 插件未启用 | 第 3 步 |

> 若拿不到日志，三条根因互不冲突，可全部做一遍（顺序按命中概率排）。

---

## 第 1 步：给 9 个云函数补配 `CLOUDBASE_APIKEY`

依据 `docs/env-config.md`：云函数 V2 / PG 环境部署后**必须**注入环境级 API Key，
否则数据库、云存储、云函数调用都会报“缺密钥”。

操作路径（云开发平台控制台）：

1. 打开 https://tcb.cloud.tencent.com/dev#/scf （或用微信开发者工具 → 云开发 → 云函数）。
2. 进入环境 `panicky-ptarmigan-d7dr290e0c7ee8`。
3. 对 **9 个函数逐个**进入「配置」/「API Key 设置」：
   `fn_user`、`fn_course`、`fn_order`、`fn_group`、`fn_notify`、`fn_content`、`fn_admin`、`fn_timer`、`fn_code`。
4. 开启「API Key 设置」的自动注入，确认环境变量出现 `CLOUDBASE_APIKEY`。
5. **必须选择「服务端 API Key（Server API Key，管理员权限）」**，不要选「客户端 Publishable Key（匿名权限）」：
   18 个集合权限是「仅管理端（云函数）可读写」，用匿名权限的 Key 访问会全部返回 `PERMISSION_DENIED`，
   同样被兜底成 `INTERNAL_ERROR`。新建 Key 时按服务端/管理员用途创建并授予读写数据库权限。

> 另外 4 个用到 `cloud.openapi.*` 的函数（`fn_user` / `fn_content` / `fn_notify` / `fn_code`）
> 还需账号级 `TCB_SECRET_ID` / `TCB_SECRET_KEY`，仅在真正调用 openapi（如手机号解密、内容安全）时才需要，
> 与本次 `INTERNAL_ERROR` 无关，可暂缓。

---

## 第 2 步：创建 18 个集合 + 导入索引

18 个集合清单见 `docs/db.md`（表 6-1）；索引见 `scripts/db-indexes.json`（10 唯一 + 15 普通）。

### 方式一：控制台手工建（无依赖，推荐先用）

**PG 模式环境不能用微信开发者工具的云开发控制台建集合**（官方说明：微信开发者工具暂不支持 PG 环境展示与操作，
会报找不到集合或写入失败）。请到 **腾讯云云开发控制台 → 数据库 → Document 编辑器（pgdoc_data schema）**
创建以下 18 个集合：

```
users, privacy_consent, courses, content_audit, popup_config,
orders, enrollments, refund_log, pg_groups, group_members, group_records,
subscriptions, notify_log, op_admins, op_logs, scene_map, id_seq, risk_log
```

权限统一设为「仅管理端（云函数）可读写」；若使用 pgdoc 的基础权限，确保云函数使用的服务端 API Key 具备读写权限。

索引：`scripts/db-indexes.json` 需在控制台或 `@cloudbase/manager-node` 导入
（`wx-server-sdk` 无建索引 API，`db-init.js` 只建集合、不建索引）。

### 方式二：跑 `db-init.js` 自动建集合

需要一个已装 `wx-server-sdk`、且能访问该云环境的 Node 环境：

```powershell
cd <仓库根目录>
npm install wx-server-sdk      # 若已装可跳过
node scripts/db-init.js        # 先 --dry-run 预览：node scripts/db-init.js --dry-run
```

会创建 18 个集合，并初始化 `id_seq` 的 4 个编号键（`ENR/GRP/REC/RF_YYYYMMDD`，初值 0）。
索引仍需另行导入。

---

## 第 3 步：启用 pgdoc 插件

依据 `docs/env-config.md`：当前环境为 **PostgreSQL 底座**，而全量代码用的是
`db.collection().where().get()` 文档型 SDK 调用，靠 `pgdoc` 插件翻译成 PG 查询；
插件未启用时文档型调用会失败。

操作路径：

1. 打开云开发控制台 → 数据库 → Document 编辑器。
2. 首次部署前启用 `pgdoc` 插件（使文档型 SDK 调用方式不变）。
3. 启用后回到开发者工具复测任意接口。

---

## 附：本地工具链现状（记录备查）

- `tcb` CLI：已装（CloudBase CLI 3.10.1），但**未登录**（`tcb login` 需浏览器授权）。
- 本地无 `node_modules`，`db-init.js` 完整跑需先 `npm install wx-server-sdk`。
- 注意：`tcb` 内部会调用 `reg.exe`；若在受限沙箱中运行 `tcb` 被拦截，
  需在「设置 → 安全中心 → 命令安全 → 程序黑名单」移除 `reg.exe`，或改在本机终端执行。

> 建议优先级：**第 0 步（拿真实报错）> 第 1 步 > 第 2 步 > 第 3 步**。
> 第 0 步成功拿到日志后，通常只需按日志对应项处理 1~2 项即可恢复。
