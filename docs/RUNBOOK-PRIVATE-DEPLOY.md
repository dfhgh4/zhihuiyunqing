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
| `no-external-service` | `.env` 中 URL/ENDPOINT/DSN 均为 localhost/127.0.0.1 |
| `no-cdn-assets` | 源码未引用 Google Fonts、jsDelivr、unpkg、cdnjs |
| `db-connect` | `select 1` 成功 |
| `schema-tables` | 60 张业务表 |
| `rls-enabled` | 60 张表启用 RLS |
| `rls-default-deny` | 无租户上下文查询 `attempts` 返回 0 |
| `build-artifact` | `apps/web/.next/BUILD_ID` 存在 |
| `app-health` | `/api/health` 返回 `status: ok` |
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
```
