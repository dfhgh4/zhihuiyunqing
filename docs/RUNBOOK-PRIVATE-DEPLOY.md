# 私有化部署与离线验收 Runbook

| 项目 | 内容 |
|---|---|
| 适用 | 个人自用 / 单机私有化部署 |
| 脚本 | `infra/scripts/private-install.sh`、`offline-verify.mjs`、`private-package.sh` |
| 证据 | `docs/reports/private-offline-report.json` |
| 备份/回滚 | `docs/RUNBOOK-BACKUP.md` |

---

## 1. 部署形态

```text
浏览器
  │
  ├─ Next.js 15（apps/web，Node 22）
  ├─ PostgreSQL 16（端口 55432，RLS 强制租户隔离）
  └─ 可选外部服务：
       AI 网关（AI_BASE_URL）
       视觉模型（AI_VISION_BASE_URL / AI_VISION_MODEL）
       OpenMAIC（OPENMAIC_BASE_URL）
       S3/MinIO（S3_ENDPOINT）
       SMTP（SMTP_HOST）
```

核心闭环（注册、校准、答题、判分、掌握度、诊断、路径、内容审核、播放器、家长周报）
不依赖 Redis、S3、SMTP 或公网 CDN。可选服务未配置时对应功能应显示未启用，不能阻塞主流程。

### 1.1 无 SMTP 的登录方式

完全离线环境没有邮件服务时，在 `.env` 中设置：

```text
AUTH_OTP_DEV_CODE=true
AUTH_ALLOW_INSECURE_OTP_CODE=true
```

验证码会写入服务端日志，并在 `/api/auth/otp/send` 响应中返回 `devCode`。
`AUTH_ALLOW_INSECURE_OTP_CODE` 是生产环境启用 dev code 的显式确认；只设置
`AUTH_OTP_DEV_CODE=true` 会导致启动校验失败。该组合只适用于单机自用或可信内网，
禁止在公网暴露时启用；有 SMTP 时必须保持 `AUTH_OTP_DEV_CODE=false`。

### 1.2 试卷导入与题目生产

试卷导入依赖对象存储和视觉模型，默认关闭：

```text
FEATURE_PAPER_INGESTION=true
AI_VISION_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
AI_VISION_API_KEY=标准方舟 API Key（Agent Plan 专属 Key 不支持图片）
AI_VISION_MODEL=doubao-seed-2-0-lite-260428
AI_VISION_TIMEOUT_MS=90000
AI_VISION_MAX_TOKENS=4096
```

- 识别与导出是异步任务，需要保持 `pnpm worker:loop` 运行（领取 `question_recognize`、`paper_export`）。
- 图片通过 S3 签名 URL 展示；CSP 会自动把 `S3_ENDPOINT` 加入 `img-src`，生产环境需同时配置 bucket CORS。
- 本地没有 MinIO 时可运行 `pnpm s3:dev`（S3 兼容开发服务，数据在 `.data/s3`），再启动 `pnpm dev`。
- 未配置 `AI_VISION_MODEL` 时，切题与保存仍可用，识别接口返回 503，不影响其他功能。

---

## 2. 前置条件

- Node.js 22+、pnpm 10+。
- PostgreSQL 16，端口 55432（或通过 `PGPORT` 指定）。
- 角色：
  - `k12`：数据库 owner / 迁移账号。
  - `k12_app`：登录角色，成员属于 `app_runtime`，受 RLS 约束。
  - `k12_content`：内容只读角色（BYPASSRLS，仅 SELECT 题库与图谱）。
- 目标机器可离线；首次安装包通过 U 盘或内网传输。

---

## 3. 安装

```bash
tar -xzf k12-private-<commit>-<date>.tar.gz
cd k12-private-<commit>-<date>
sha256sum -c ../../k12-private-<commit>-<date>.tar.gz.sha256
bash infra/scripts/private-install.sh --yes
```

脚本行为：

1. 检查 Node 22+、pnpm、psql。
2. 缺少 `.env` 时从 `.env.example` 复制，并提示修改 `SESSION_SECRET` 与数据库密码。
3. `pnpm install --frozen-lockfile`。
4. 数据库不存在则创建；新库依次执行：
   - `infra/db/migrations/*.sql`
   - `gate0_rls.sql`、`m1_policies.sql`、`m2_policies.sql`、`m3_policies.sql`、`m4_policies.sql`、`m5_policies.sql`、`runtime_role.sql`
5. 已存在业务表时跳过迁移，避免覆盖数据；升级走备份与迁移流程。
6. `pnpm build`。

启动：

```bash
pnpm --filter @k12/web start
```

---

## 4. 离线验收

```bash
node infra/scripts/offline-verify.mjs
```

检查项：

| 检查 | 通过标准 |
|---|---|
| `env-file` | `.env` 存在 |
| `no-external-service` | 核心数据库/应用地址均为 localhost/127.0.0.1；可选外部服务（AI/S3/SMTP/DeepTutor/OpenMAIC）只记 WARN |
| `no-cdn-assets` | 源码未引用 Google Fonts、jsDelivr、unpkg、cdnjs |
| `db-connect` | `select 1` 成功 |
| `schema-tables` | 至少 70 张业务表 |
| `rls-enabled` | 业务表全部启用 RLS |
| `rls-policies` | 至少 123 条策略 |
| `rls-default-deny` | 无租户上下文查询 `attempts` 返回 0 |
| `build-artifact` | `apps/web/.next/BUILD_ID` 存在 |
| `app-health` | `/api/health` 返回 `status: ok` |
| `security-headers` | CSP、nosniff、Referrer-Policy、X-Frame-Options 生效 |
| `otp-no-smtp` | 非生产环境直接返回 `devCode`，不依赖 SMTP |
| `local-login` | OTP 验证返回 `activeOrgId` |

报告写入 `docs/reports/private-offline-report.json`，包含 commit、脏文件数、逐项结果。
退出码 0 表示全部通过。

> 说明：该脚本验证“运行时不依赖外部网络与 CDN”。真正的物理断网验收需要在目标机器
> 拔掉外网/关闭出口后重复执行；本脚本不能替代宿主层网络隔离测试。

---

## 5. 安装包

```bash
bash infra/scripts/private-package.sh
```

产物（`dist/`）：

- `k12-private-<commit>-<date>.tar.gz`
- `.tar.gz.sha256`
- `.manifest.json`：commit、脏文件数、sha256、大小、文件数、包含/排除目录

安装包不包含 `node_modules`、`.next`、`dist`、`backups`、测试截图与回收站文件。
目标机器解压后必须重新 `pnpm install` 与 `pnpm build`（脚本已包含）。

---

## 6. 升级与回滚

```bash
pnpm release:pre-upgrade
git pull
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm build
node infra/scripts/offline-verify.mjs
```

回滚：

```bash
bash infra/scripts/upgrade-rollback.sh rollback backups/k12-<时间>.dump --yes
```

数据库备份、恢复、往返校验详见 `docs/RUNBOOK-BACKUP.md`。

---

## 7. 验收记录

| 项目 | 证据 |
|---|---|
| 离线验收 | `docs/reports/private-offline-report.json` |
| 生产预检 | `docs/reports/production-preflight.json` |
| 备份恢复往返 | `docs/reports/backup-restore-report.json` |
| 内容审核与来源 | `scripts/content-e2e.mjs` 输出 `.impeccable/review/content-e2e.json` |
| 家长授权撤回 | `scripts/guardian-e2e.mjs` 输出 `.impeccable/review/guardian-e2e.json` |
| 播放器可信时长 | `scripts/lesson-e2e.mjs` 输出 `.impeccable/review/lesson-e2e.json` |

安装完成后至少执行一次完整验收：

```bash
pnpm gate0:smoke
pnpm test
pnpm m3:isolation
pnpm e2e:content
pnpm e2e:lesson
pnpm e2e:guardian
node infra/scripts/offline-verify.mjs
pnpm prod:preflight
```

---

## 8. 生产 HTTPS 与上线门禁

### 8.1 推荐拓扑

```text
浏览器
  │ HTTPS
  ▼
Caddy / Nginx（TLS 终止）
  │ http://127.0.0.1:3000
  ▼
Next.js 15（apps/web）
  │
  └─ PostgreSQL 16（55432，RLS）
```

- 不要把 3000 直接暴露到公网；反向代理必须覆盖或追加 `X-Forwarded-For`、`X-Forwarded-Host`。
- 应用只取 `X-Forwarded-For` 的最后一跳作为客户端 IP，用于 OTP 限流；直接暴露时该头可被伪造。
- 静态资源与页面同源部署，不依赖 CDN。

Caddy 示例：

```caddyfile
app.example.com {
  encode gzip
  reverse_proxy 127.0.0.1:3000
}
```

### 8.2 生产环境变量

```env
NODE_ENV=production
APP_URL=https://app.example.com
AUTH_CSRF_STRICT=true
SESSION_SECRET=<openssl rand -base64 48>
# 公网有 SMTP 时必须关闭
AUTH_OTP_DEV_CODE=false
```

- `.env` 中的数据库密码必须改为强密码，不使用 `k12_dev_password`。
- 生产构建自动下发 CSP、HSTS、X-Frame-Options、Permissions-Policy 与 nosniff；HSTS 只在 HTTPS 响应下被浏览器采纳。
- 会话 Cookie 在生产环境为 `HttpOnly + Secure + SameSite=Lax`，因此生产登录必须走 HTTPS。
- 修改 `NEXT_PUBLIC_*` 或 CSP 白名单后必须重新构建；`headers()` 在构建期固化。

### 8.3 上线门禁

```bash
pnpm build
pnpm --filter @k12/web start        # 或交给 systemd / PM2 管理
pnpm prod:preflight                # 本地/内网：允许 WARN
pnpm prod:preflight -- --strict    # 公网：WARN 视为失败
node infra/scripts/offline-verify.mjs
```

预检项：

| 检查 | 说明 |
|---|---|
| `required-env` / `session-secret` | 必需变量与高熵会话密钥 |
| `node-env` / `app-url` / `https-app-url` | 生产模式与 HTTPS |
| `otp-dev-code-guard` | 生产环境禁止无确认的开发验证码 |
| `db-tables` / `db-rls` / `db-policies` | 至少 70 表、全量 RLS、至少 123 条策略 |
| `db-runtime-role` / `db-rls-default-deny` | `app_runtime` 存在且默认拒绝 |
| `db-user-lifecycle-functions` | 用户删除、自助注销与邮箱修改函数已部署（6 个） |
| `build-artifact` / `app-health` / `app-readiness` | 构建产物与健康检查 |
| `security-headers` | CSP、HSTS、XFO、Permissions-Policy、nosniff |
| `backup-recent` | 最近 24 小时内有一次备份 |

报告写入 `docs/reports/production-preflight.json`。

### 8.4 外部依赖上线清单

- [ ] 正式 S3/MinIO：配置 `S3_ENDPOINT`、`S3_BUCKET`、密钥与生命周期策略；执行一次 `pnpm s3:backup` 与恢复。
- [ ] 试卷导入：配置 `AI_VISION_*` 与 `FEATURE_PAPER_INGESTION=true`；保持 `pnpm worker:loop` 运行；确认 bucket CORS 与 CSP 的 `img-src` 已放行 `S3_ENDPOINT`。
- [ ] 正式 SMTP：配置 `SMTP_HOST`、账号密码与发件域名；关闭 `AUTH_OTP_DEV_CODE`。
- [ ] DeepTutor：使用 `https://ai.<domain>`；`CORS_ORIGINS` 只允许该域名；`K12_SSO_REDIRECT_ORIGINS` 与 `K12_API_URL` 均为 HTTPS。
- [ ] livebook：独立 origin + TLS；`NEXT_PUBLIC_LIVEBOOK_ORIGIN` 使用 https 并重新构建。
- [ ] 备份：每日 `pnpm db:backup`，每周 `pnpm db:roundtrip`，升级前 `pnpm release:pre-upgrade`。
