# DeepTutor 接入方案（C 端 AI 学习空间）

| 项目 | 内容 |
|---|---|
| 目标 | 在主应用之外提供 C 端 AI 学习空间，并与 B 端机构共用用户、学情与内容 |
| 接入形态 | DeepTutor 独立服务 + 子域 + SSO；主应用为身份/题库/掌握度事实源 |
| 数据策略 | 双写同步：学习事件双方写入，掌握度由主应用统一计算 |
| 当前阶段 | Phase 1 SSO 骨架已实现；DeepTutor 安装与端到端联调待执行 |
| 更新日期 | 2026-11-20 |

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
| 已发布内容 | 主应用 | 主 → DeepTutor | 仅 `published` 可见 |
| 聊天/记忆/知识库/书籍 | DeepTutor | 不出 DeepTutor | 个人数据，按用户隔离 |
| DeepTutor 生成内容 | DeepTutor | DeepTutor → 主应用 | 以 `draft` 进入审核，不自动发布 |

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
x-deeptutor-sync-key: <HMAC>
```

返回知识点、先修边、题目元数据、课标映射；只读，带 `snapshotVersion`。

### 4.2 学习事件回写（主应用接收）

```http
POST /api/integrations/deeptutor/events
{
  "eventId": "uuid",
  "userId": "uuid",
  "orgId": "uuid",
  "type": "practice.attempt",
  "occurredAt": "ISO8601",
  "payload": { "questionId": "...", "answer": "...", "correct": true }
}
```

主应用写入 `attempts` / `mastery`，并返回最新掌握度。

### 4.3 掌握度快照（主应用提供）

```http
GET /api/integrations/deeptutor/mastery?userId=
```

DeepTutor 用返回值刷新本地展示，不自行覆盖。

### 4.4 生成内容回传（主应用接收）

```http
POST /api/integrations/deeptutor/content
```

写入 `content_items`（`source=deeptutor`），状态 `draft`，进入审核。

服务间认证：`x-deeptutor-sync-key` = HMAC(secret, timestamp + body)，5 分钟有效期。

## 5. 安全与合规

- SSO 票据 60 秒有效，单次使用；生产环境可加 `jti` 重放表。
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
NEXT_PUBLIC_DEEPTUTOR_ORIGIN=http://127.0.0.1:3020
```

### DeepTutor

```env
K12_SSO_SECRET=<same as DEEPTUTOR_SSO_SECRET>
K12_SSO_REDIRECT_ORIGINS=http://127.0.0.1:3020
K12_SSO_ADMIN_EMAILS=
CORS_ORIGINS=http://127.0.0.1:3020
```

DeepTutor 需开启鉴权（`data/user/settings/auth.json` 中 `enabled=true`），否则 SSO 端点返回 400。

## 7. 实施阶段

| 阶段 | 内容 | 状态 |
|---|---|---|
| P1 | SSO 票据、DeepTutor SSO 端点、C 端入口、CSP 白名单 | 已完成并浏览器端到端验证 |
| P2 | 课程/题库快照 API 与 DeepTutor 只读同步 | 未开始 |
| P3 | 学习事件双写与掌握度回写 | 未开始 |
| P4 | 生成内容回传审核、C 端权益 | 未开始 |
| P5 | B/C 机构作用域、共享知识库、数据删除与备份 | 未开始 |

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

下一步：在 DeepTutor 设置中把 LLM 指向方舟 Agent Plan（OpenAI 兼容），再实施课程/题库快照与学习事件双写。

## 9. 未决问题

1. C 端用户是否允许同一邮箱同时属于多个机构？默认以当前 `orgId` 为同步作用域。
2. DeepTutor 生成内容回传是否需要教师审核，还是 C 端个人内容仅个人可见？
3. 双写失败时的重试与告警渠道（当前计划：主应用 outbox + 定时重试）。
4. DeepTutor 升级策略：SSO 端点与同步适配器需独立成 patch，避免与上游冲突。
