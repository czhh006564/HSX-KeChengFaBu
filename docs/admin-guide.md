# 机构管理端部署与账号说明（S1.7/S1.8、A-05、DG-05）

## 静态托管（表 5-2）

管理端 9 个 HTML 页面全部托管于**云开发静态网站**，不另外部署，现已全部交付（S2.4 / S3.6 / S4.1）：

| OP | 表 5-2 路径 | 仓库文件 | 权限 | 主要接口 |
| --- | --- | --- | --- | --- |
| OP-01 | `/login` | `admin/login.html` | 运营 / 管理员 | `admin.login` |
| OP-02 | `/course/list` | `admin/course/list.html` | 运营 | `admin.courseList`、`content.publish/offline` |
| OP-03 | `/course/edit` | `admin/course/edit.html` | 运营 | `admin.courseUpsert` |
| OP-04 | `/content/review` | `admin/content/review.html` | 运营 / 管理员 | `content.review`、`content.publish`、`admin.popupPublish` |
| OP-05 | `/content/audit-log` | `admin/content/audit-log.html` | 仅管理员 | `content.auditLog`、`timer.scanExpire/scanActivity`（`force:true` 管理员补跑） |
| OP-06 | `/order/manage` | `admin/order/manage.html` | 运营 | `admin.orderList`、`admin.confirmOffline` |
| OP-07 | `/group/manage` | `admin/group/manage.html` | 运营 | `admin.groupList` |
| OP-08 | `/dashboard` | `admin/dashboard.html` | 运营 / 管理员 | `admin.dashboard` |
| OP-09 | `/popup/manage` | `admin/popup/manage.html` | 运营 / 管理员 | `admin.popup*`、`content.review`、`course.popup` |

**部署要点**：把 `admin/` 目录内容上传到静态网站托管根目录，并配置路径重写（`/login` → `login.html`、`/course/list` → `course/list.html`、`/popup/manage` → `popup/manage.html`，其余同规则）；`admin/assets/common.css`、`common.js`、`page.js` 为公共层（角色门禁、统一错误码、表格与游标分页）。Web SDK 由页面 script 标签从 `https://static.cloudbase.net/cloudbase-js-sdk/3.11.4/cloudbase.full.js` 引入，云环境 ID 占位在 `admin/assets/common.js` 的 `CONFIG.env`，替换清单见 `docs/env-config.md`。

## 鉴权边界

1. Web SDK `anonymousAuthProvider().signIn()` **仅获得云函数调用资格**，不代表运营身份。
2. `admin.login`（`fn_admin`）用 `account`/`password` 校验 `op_admins`，返回 HMAC-SHA256 签名的 token（8 小时）与角色；失败统一提示、不泄露账号枚举并写 `op_logs`。
3. token/角色在**云函数内**由 `cloudfunctions/common/auth.js` 的 `assertAdmin` 校验；管理端 `admin/assets/common.js` 只做跳转保护。
4. 角色：`ops` 运营、`admin` 管理员；审核日志（`content.auditLog`）与补跑/降级入口仅管理员可见（Q-12）。`admin-body` 的 `data-role` 由前端用于显示隐藏，**不作为权限依据**。
5. 登录成功后落到 OP-08 `/dashboard`（表 5-2 登录后落地页）。

## 账号初始化（S0.4）

`op_admins` 由机构初始化运营与管理员账号并划分角色（DG-05）；仓库不保存任何真实凭据。`passwordHash` 格式 `salt:scryptHash`（见 `docs/api.md`），密钥环境变量 `MPS_ADMIN_TOKEN_KEY`。

## OP-09 弹窗管理约束

仅配置内容数据字段：绑定已发布课程、封面（cloud:// fileID）、标题、广告文案与规则摘要、展示窗口。禁止 `page`、`jumpUrl`、`triggerTiming`、`frequency`、`helperOpenid`、`reward`、`inviter`（D-16、表 6-6a）。客户端仅首页 P-01 弹窗、可关闭、点击直达绑定课程详情，唯一生效由 `activeKey` 稀疏唯一索引与事务保证（D-17、A-09、AC-T08）。
