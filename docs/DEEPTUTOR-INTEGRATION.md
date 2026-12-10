# DeepTutor 接入方案（C 端 AI 学习空间）

| 项目 | 内容 |
|---|---|
| 目标 | 在主应用之外提供 C 端 AI 学习空间，并与 B 端机构共用用户、学情与内容 |
| 接入形态 | DeepTutor 独立服务 + 子域 + SSO；主应用为身份/题库/掌握度事实源 |
| 数据策略 | 双写同步：学习事件双方写入，掌握度由主应用统一计算 |
| 当前阶段 | P1–P4 已实现并端到端验证；P5 部分完成（B/C 作用域），数据删除与备份待补 |
| 更新日期 | 2026-11-21 |

---

## 1. 总体架构

```text
浏览器
  ├─ 主应用 app.<domain>（Next.js）
  │    ├─ B 端：机构/班级/作业/审核/审计
  │    ├─ C 端：个人工作区/练习/诊断/路径/报告
  │    └─ /api/deeptutor/sso  → 签发 60s 票据 → 302
  │
  └─ DeepTutor ai.<domain>（FastAPI + Web）
       ├─ /api/auth/sso 校验票据 → 设置 dt_token → 回跳 Web
       ├─ 会话、记忆、知识库、书籍、阅读、研究
       └─ 同步适配器：拉取课程/题库，回写学习事件
```

- **主应用**：身份、机构、班级、题库、知识点、掌握度、内容版本、审核、审计。
- **DeepTutor**：聊天、阅读、研究、记忆、个人知识库、生成的书/视频/音频。
- **共享**：用户身份、课程结构、题库快照、学习事件、已发布内容。

## 2. SSO 流程

1. 用户在主应用点击「AI 学习空间」。
2. 主应用 `GET /api/deeptutor/sso` 校验会话，签发 HS256 票据：
   - `iss=k12`、`aud=deeptutor`、`sub=userId`、`orgId`、`email`、`name`、`jti`、`exp=60s`。
3. 302 到 `DEEPTUTOR_API_URL/api/auth/sso?ticket=...&redirect=DEEPTUTOR_WEB_URL`。
4. DeepTutor 校验签名/iss/aud/exp，按邮箱映射本地账号：
   - 不存在则创建普通用户（随机密码，后续只走 SSO）。
   - 首个用户不会被误提升为管理员；`K12_SSO_ADMIN_EMAILS` 可显式指定管理员。
5. 设置 `dt_token` Cookie，302 回 DeepTutor Web 首页。
6. 主应用记录审计 `deeptutor.sso_issued`。

票据只用于登录，不携带权限；DeepTutor 内部权限仍由自身角色控制。

## 3. 数据边界

| 数据 | 事实源 | 同步方向 | 说明 |
|---|---|---|---|
| 用户/机构/角色 | 主应用 | 主 → DeepTutor | SSO 票据中的 `sub/email/orgId` |
| 知识点/先修/课标 | 主应用 | 主 → DeepTutor | 只读快照，带版本号 |
| 题目/答案/解析 | 主应用 | 主 → DeepTutor | DeepTutor 不修改题库 |
| 练习/作答事件 | 双方 | 双写 | 事件带 `eventId` 幂等，主应用重算掌握度 |
| 掌握度 | 主应用 | 主 → DeepTutor | DeepTutor 只展示，不本地覆盖 |
| 学习路径 | 主应用 | 主 → DeepTutor | 以主应用节点为准 |
| 权益/配额 | 主应用 | 主 ← DeepTutor 扣减 | 个人权益优先，其次机构；无配置默认放行 |
| 已发布内容 | 主应用 | 主 → DeepTutor | 仅 `published`；可见范围为 public 或本机构 |
| 聊天/记忆/知识库/书籍 | DeepTutor | 不出 DeepTutor | 个人数据，按用户隔离 |
| DeepTutor 生成内容 | DeepTutor | DeepTutor → 主应用 | 以 `draft` 进入审核，不自动发布 |
| 账号删除 | 主应用 | 主 → DeepTutor | 先检查教学资产；DeepTutor 清理失败则中止 |

### 双写冲突规则

1. 用户、题库、知识点、课标、已发布内容：**主应用覆盖 DeepTutor**。
2. 掌握度：双方都可以收到事件，但只有主应用计算；DeepTutor 收到计算结果后覆盖本地展示值。
3. 会话、记忆、知识库：DeepTutor 独占，主应用不写。
4. 生成内容：DeepTutor 写入主应用时一律 `draft`，必须经过审核。
5. 所有同步请求带 `eventId` 或 `snapshotVersion`，重复请求返回已处理结果。

## 4. 同步 API 规划

### 4.1 课程与题库快照（主应用提供）

```http
GET /api/integrations/deeptutor/curriculum?orgId=&version=
x-deeptutor-sync-key: t=<unix 秒>,v1=<HMAC-SHA256>
```

返回学科、知识点、先修边、课标映射、题目（draft + published，平台题 + 本机构题）、已发布内容（`publishedContent`，含发布版本快照与知识点关联）及题目-知识点权重；带 `snapshotVersion`，`version` 命中时返回 `notModified`。

### 4.2 学习事件回写（主应用接收）

```http
POST /api/integrations/deeptutor/events
{
  "eventId": "uuid",
  "userId": "uuid",
  "orgId": "uuid",
  "type": "practice.attempt",
  "occurredAt": "ISO8601",
  "payload": { "questionId": "uuid", "answer": "A", "durationMs": 4200 }
}
```

主应用重新判分、写入 `attempts`、重算掌握度，并返回题目关联知识点的最新掌握度。`eventId` 作为 `clientAttemptId` 保证幂等，重复请求返回同一条记录。

### 4.3 掌握度快照（主应用提供）

```http
GET /api/integrations/deeptutor/mastery?orgId=&userId=
```

DeepTutor 用返回值刷新本地展示，不自行覆盖。

### 4.4 生成内容回传（主应用接收）

```http
POST /api/integrations/deeptutor/content
{
  "contentId": "uuid",
  "orgId": "uuid",
  "userId": "uuid",
  "type": "micro_lesson",
  "title": "...",
  "subjectId": "math",
  "visibility": "private",
  "payload": { }
}
```

写入 `content_items`（`source=ai`，`payload.origin=deeptutor`），状态固定 `draft`，并生成 v1 `content_versions`；仅机构 owner/admin/teacher/content_editor 可回传，C 端个人内容留在 DeepTutor。

服务间认证：`x-deeptutor-sync-key` = `t=<unix 秒>,v1=<HMAC>`，签名内容 `METHOD\n<path?query>\n<timestamp>\n<sha256(body)>`，5 分钟有效期。

### 4.5 C 端权益查询与消耗

```http
GET /api/integrations/deeptutor/entitlements?orgId=&userId=&feature=ai_tutor
POST /api/integrations/deeptutor/entitlements/consume
{ "eventId": "uuid", "orgId": "uuid", "userId": "uuid", "feature": "ai_tutor" }
```

- 个人权益（`entitlements.user_id`）优先，其次机构权益；都没有时默认放行。
- 消耗通过 `app_consume_entitlement` 原子扣减；`eventId` 写入 `usage_ledger` 幂等，重复请求不二次扣减。
- 新注册 C 端用户在个人空间创建时获得 `ai_tutor: 100 次/月`。
- DeepTutor 每个聊天回合在 `start_turn` 前扣减一次；额度用尽返回 `entitlement_exhausted`，主应用不可达时默认放行（`K12_ENTITLEMENT_FAIL_CLOSED=1` 可改为拒绝）。

### 4.6 用户删除联动

```http
DELETE /api/admin/users/{userId}     # 主应用管理员接口
DELETE /api/k12/users/{username}     # DeepTutor 服务接口（HMAC）
```

- 删除前检查教学资产：题目、内容、内容版本、审核记录、作业任一存在时返回 409，要求先转移或归档。
- 系统级引用置空：题目/误区审核人、Prompt 版本创建人、作业批改人、用量与 AI 运行归属。
- 学习数据随主应用账号级联删除（练习、掌握度、会话、成员关系、权益等）。
- DeepTutor 侧删除账号记录、模型授权、用户工作区与 K12 绑定；接口幂等，用户不存在时返回 `deleted=false`。
- DeepTutor 清理失败时主应用中止删除，避免残留账号。

部署（SQL 均幂等，可重复执行）：

```bash
pnpm db:rls        # 仅用户删除函数（WSL 开发环境）
pnpm db:rls:all    # 权益函数 + 角色授权 + 用户删除函数
# 生产 Linux 可直接运行：
bash infra/scripts/db-apply-rls.sh <数据库名> --all
```

### 4.7 DeepTutor Web 入口

设置 → 功能与集成 → **K12 学习空间**（`/settings/k12`）展示：

- 连接状态与空间作用域（C 端个人 / B 端机构）
- 当前生效权益与剩余额度
- 最近同步时间、知识点/题目/已发布内容数量
- 「刷新同步」按钮（调用 `POST /api/k12/sync`，未绑定或未配置时禁用）

前端补丁位于 `integrations/deeptutor/web/`，语言键见 `web/locale-keys.json`。

## 5. 安全与合规

- SSO 票据 60 秒有效，单次使用；配置 `K12_SSO_JTI_DB` 后使用 SQLite 共享重放表，支持多进程/多 worker，未配置时回退单进程内存表。
- Cookie：`HttpOnly`、`SameSite=Lax`；HTTPS 下 `Secure`。
- CORS：DeepTutor 开启鉴权后必须显式配置 `CORS_ORIGINS`，只允许 `ai.<domain>`。
- PII：主应用只传必要字段（`sub/email/name/orgId`）；DeepTutor 不存密码。
- 数据删除：主应用删除用户时，调用 DeepTutor 管理接口清理 `users/<uid>`。
- 审计：SSO 签发、同步失败、内容回传均写入审计。

## 6. 部署配置

### 主应用

```env
DEEPTUTOR_API_URL=http://127.0.0.1:8010
DEEPTUTOR_WEB_URL=http://127.0.0.1:3020
DEEPTUTOR_SSO_SECRET=<32+ chars>
DEEPTUTOR_SSO_TTL_SECONDS=60
DEEPTUTOR_SYNC_SECRET=<32+ chars，与 DeepTutor K12_SYNC_SECRET 相同>
NEXT_PUBLIC_DEEPTUTOR_ORIGIN=http://127.0.0.1:3020
```

### DeepTutor

```env
K12_SSO_SECRET=<same as DEEPTUTOR_SSO_SECRET>
K12_SSO_REDIRECT_ORIGINS=http://127.0.0.1:3020
K12_SSO_ADMIN_EMAILS=
K12_API_URL=http://127.0.0.1:3000
K12_SYNC_SECRET=<same as DEEPTUTOR_SYNC_SECRET>
K12_SYNC_TIMEOUT_SECONDS=30
K12_ENTITLEMENT_FEATURE=ai_tutor
K12_ENTITLEMENT_FAIL_CLOSED=0
CORS_ORIGINS=http://127.0.0.1:3020
```

DeepTutor 需开启鉴权（`data/user/settings/auth.json` 中 `enabled=true`），否则 SSO 端点返回 400。

### 生产环境（HTTPS）

```env
# 主应用
APP_URL=https://app.example.com
DEEPTUTOR_API_URL=https://ai.example.com
DEEPTUTOR_WEB_URL=https://ai.example.com
DEEPTUTOR_SSO_SECRET=<32+ chars>
DEEPTUTOR_SSO_TTL_SECONDS=60
DEEPTUTOR_SYNC_SECRET=<32+ chars，与 DeepTutor K12_SYNC_SECRET 相同>
NEXT_PUBLIC_DEEPTUTOR_ORIGIN=https://ai.example.com
```

```env
# DeepTutor
K12_SSO_SECRET=<same as DEEPTUTOR_SSO_SECRET>
K12_SSO_REDIRECT_ORIGINS=https://ai.example.com
K12_API_URL=https://app.example.com
K12_SYNC_SECRET=<same as DEEPTUTOR_SYNC_SECRET>
CORS_ORIGINS=https://ai.example.com
# 多进程/多 worker 时使用共享 JTI 重放表
K12_SSO_JTI_DB=/data/k12-sso-jti.sqlite
```

- `CORS_ORIGINS` 只允许 `https://ai.<domain>`，不要把主应用域名加入。
- HTTPS 下 `dt_token` 使用 `Secure`；主应用会话 Cookie 同样为 `HttpOnly + Secure + SameSite=Lax`。
- 修改 `NEXT_PUBLIC_DEEPTUTOR_ORIGIN` 后必须重新构建主应用：CSP `frame-src` 在构建期固化。
- 反向代理为 `app.<domain>` 与 `ai.<domain>` 分别签发证书；上线前执行 `pnpm prod:preflight -- --strict`。

## 7. 实施阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| P1 | SSO 票据、DeepTutor SSO 端点、C 端入口、CSP 白名单 | 已完成并浏览器端到端验证 |
| P2 | 课程/题库快照 API 与 DeepTutor 只读同步 | 已完成：1001 知识点 / 1459 先修边 / 3622 题；版本缓存命中 |
| P3 | 学习事件双写与掌握度回写 | 已完成：主应用判分、attempts 幂等写入、掌握度重算 |
| P4 | 生成内容回传审核、C 端权益 | 已完成：`draft` 回传 + 个人权益查询/幂等扣减 + 聊天前限额 |
| P5 | B/C 机构作用域、共享知识库、数据删除与备份 | 已完成：B/C 作用域、共享已发布内容、用户删除联动、数据备份 |

## 8. 联调记录（2026-11-21）

环境：

- 后端：`http://127.0.0.1:8010`（`deeptutor serve --port 8010`）
- Web：`http://127.0.0.1:3020`（`BACKEND_PORT=8010 NEXT_PUBLIC_API_BASE=http://127.0.0.1:8010 npm run dev -- -p 3020`）
- 鉴权：`data/user/settings/auth.json` 中 `enabled=true`
- 模块：联调仅启用 `core/server/web/memory/notebook/solve/visualize`；其余模块因依赖未安装而停用

结果：

| 检查 | 结果 |
|---|---|
| 主应用 `/api/deeptutor/sso` 302 并携带票据 | 通过 |
| DeepTutor `/api/auth/sso` 校验票据并设置 `dt_token` | 通过 |
| `/api/auth/status` 返回 `authenticated=true`、`role=user` | 通过 |
| 浏览器回跳 `http://127.0.0.1:3020/chat`，无登录表单 | 通过 |
| 模型配置与用户授权 | 通过：`llm=ark-code-latest`，用户 grant 已创建 |
| DeepTutor 对话 | 通过：实测 9 秒返回，6.3K tokens |

报告：`docs/reports/deeptutor-sso-e2e.json`。

### 8.1 数据同步联调（2026-11-21）

脚本：

- `node scripts/deeptutor-sync-e2e.mjs`：主应用同步 API（签名、快照、版本缓存、掌握度隔离）
- `node scripts/deeptutor-sync-dt-e2e.mjs`：OTP 登录 → SSO → 同步/权益/事件/内容回传全链路

结果（19/19 通过）：

| 检查 | 结果 |
|---|---|
| 未签名请求被拒绝 | 401 |
| 课程/题库快照可拉取 | 1001 知识点、1459 先修边、3622 题 |
| 版本命中返回 `notModified` | 通过 |
| 掌握度快照 | 5 行（真实学生）；空用户 0 行 |
| SSO 绑定与 C 端作用域 | `scope=c_end`、`orgType=personal` |
| C 端权益接口 | `target=user`、剩余 100 次 |
| C 端默认权益 | `source=user`、剩余 100 次 |
| AI 权益扣减 | 剩余 99，重复请求幂等且不二次扣减 |
| 额度用尽 | 聊天前返回 `entitlement_exhausted` |
| DeepTutor 拉取快照并落盘 | `workspace/k12/curriculum.json` + `content.json` + `mastery.json` |
| 共享已发布内容 | `publishedContent` 计数正确，实测发布 1 条后同步为 1 |
| 学习事件回写与掌握度重算 | attempt 写入，mastery=1 |
| 重复事件幂等 | 返回同一 `attemptId` |
| 生成内容回传为 draft | `content_items` 落库，1 个版本，`source=ai` |
| 重复内容回传幂等 | 返回同一 `contentId` |

报告：`docs/reports/deeptutor-sync-e2e.json`、`docs/reports/deeptutor-sync-dt-e2e.json`。

### 8.2 用户删除联调（2026-11-21）

脚本：`node scripts/deeptutor-user-delete-e2e.mjs`（10/10 通过）

| 检查 | 结果 |
|---|---|
| 成员列表包含目标账号 | 通过 |
| 不能删除自己 | 400 |
| 有教学资产时拒绝删除 | 409，`questions=1` |
| 删除成员并联动 DeepTutor | 200，`deeptutor.deleted=true` |
| 主应用账号已删除 | 通过 |
| DeepTutor 账号 / 工作区 / K12 绑定已清理 | 通过 |

报告：`docs/reports/deeptutor-user-delete-e2e.json`。

### 8.3 设置页联调（2026-11-21）

脚本：`node scripts/deeptutor-k12-settings-e2e.mjs`（6/6 通过）

| 检查 | 结果 |
|---|---|
| 设置页出现 K12 学习空间 | 通过 |
| 显示空间作用域 | C 端个人 |
| 显示默认 AI 额度 | 剩余 100 / 100 |
| 显示课程快照 | 知识点/题目 |
| 刷新同步按钮可用 | 通过 |

报告：`docs/reports/deeptutor-k12-settings-ui.json`。

下一步：在正式环境配置 HTTPS、`CORS_ORIGINS` 与 `K12_SSO_REDIRECT_ORIGINS`（主应用侧 CSP/Cookie/生产预检已就绪），并安装 DeepTutor 完整模块依赖。

## 9. 未决问题

1. C 端用户是否允许同一邮箱同时属于多个机构？默认以当前 `orgId` 为同步作用域。
2. C 端个人生成内容不回传，仅 B 端机构教职工可回传并进入审核；C 端权益默认 100 次/月，可按用户升级。
3. 双写失败时的重试与告警渠道（当前计划：主应用 outbox + 定时重试）。
4. DeepTutor 升级策略：SSO 端点与同步适配器需独立成 patch，避免与上游冲突。
5. 用户删除联动已完成；DeepTutor JWT 为无状态令牌，删除账号后旧令牌最长 24 小时仍有效，生产可增加 token 版本校验。
6. 备份：主应用已有 `db:backup`；DeepTutor 使用 `integrations/deeptutor/backup.py` 生成一致性 ZIP（SQLite 在线快照 + 用户工作区），归档含模型密钥，需加密保存。

