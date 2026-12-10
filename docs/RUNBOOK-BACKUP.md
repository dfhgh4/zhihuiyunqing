# 备份、恢复与升级回滚 Runbook

| 项目 | 内容 |
|---|---|
| 适用 | 个人自用 / 单机私有化（WSL2 PostgreSQL 16，端口 55432） |
| 脚本 | `infra/scripts/db-backup.sh`、`db-restore.sh`、`db-roundtrip-check.sh`、`upgrade-rollback.sh` |
| 证据 | `docs/reports/backup-restore-report.json` |

---

## 1. 前提

- PostgreSQL 已启动：`pnpm db:start:wsl`
- 角色 `k12`、`k12_app`、`k12_content`、`app_runtime` 已存在（`infra/scripts/wsl-setup.sh` 创建）。
- 默认连接参数：

```text
PGHOST=127.0.0.1
PGPORT=55432
PGUSER=k12
PGDATABASE=k12
PGPASSWORD=k12_dev_password
```

生产/离线环境必须修改默认密码，并通过环境变量传入，不写进脚本。

---

## 2. 备份

```bash
pnpm db:backup
# 或：bash infra/scripts/db-backup.sh /path/to/backups
```

产物：

- `backups/k12-<时间>.dump`：`pg_dump -Fc` 自定义格式。
- `backups/k12-<时间>.dump.sha256`：校验和。

保留策略（建议）：

- 每日 1 份，保留 7 天。
- 每周 1 份，保留 4 周。
- 升级前必须额外执行 `pnpm release:pre-upgrade`，该备份不参与轮转。

验证：

```bash
sha256sum -c backups/k12-<时间>.dump.sha256
```

---

## 3. 恢复

默认恢复到独立库，避免误覆盖：

```bash
# 恢复到 k12_restore
bash infra/scripts/db-restore.sh backups/k12-<时间>.dump

# 恢复到指定库
bash infra/scripts/db-restore.sh backups/k12-<时间>.dump k12_verify
```

原地覆盖开发库必须显式确认：

```bash
bash infra/scripts/db-restore.sh --yes backups/k12-<时间>.dump k12
```

说明：

- 脚本会 `DROP DATABASE IF EXISTS` 目标库再重建；目标库为 `k12` 时强制要求 `--yes`。
- 恢复保留 owner 与 ACL；`app_runtime` 的权限是 RLS 生效前提，不能用 `--no-acl` 恢复。
- 恢复后建议立即执行：

```bash
pnpm gate0:smoke
pnpm db:roundtrip
```

---

## 4. 自动化往返校验

```bash
pnpm db:roundtrip
```

流程：备份 → 恢复到 `k12_restore_check` → 对比表数 / RLS / 策略 / 题目数 → 验证默认拒绝 → 删除临时库。

通过标准（全部为 true）：

| 检查 | 期望 |
|---|---|
| `tablesMatch` | 源库与恢复库一致（当前 70） |
| `rlsMatch` | 源库与恢复库一致（当前 70） |
| `policiesMatch` | 源库与恢复库一致（当前 123） |
| `questionCountMatch` | 源库与恢复库一致 |
| `rlsDefaultDeny` | 无上下文查询 `attempts` 返回 0 |

报告写入 `docs/reports/backup-restore-report.json`。

---

## 5. 升级

```bash
# 1. 升级前备份 + 记录 commit
pnpm release:pre-upgrade

# 2. 拉取代码并安装依赖
git pull
pnpm install --frozen-lockfile

# 3. 迁移与构建
pnpm db:migrate
pnpm build

# 4. 重启应用并验证
pnpm gate0:smoke
pnpm typecheck && pnpm lint && pnpm test
```

`release:pre-upgrade` 会在 `backups/` 写 `pre-upgrade-<时间>.json`，包含：

- `gitCommit`
- `gitDirty`
- `dump` 路径

### 回滚

```bash
# 只回滚数据库（代码保持当前版本）
bash infra/scripts/upgrade-rollback.sh rollback backups/k12-<时间>.dump --yes

# 回滚数据库并提示代码切换
bash infra/scripts/upgrade-rollback.sh rollback backups/k12-<时间>.dump --yes --commit <sha>
```

脚本行为：

- 原地恢复 `k12`，必须 `--yes`。
- 不会自动执行 `git checkout`，只打印命令，避免误丢未提交修改。

---

## 6. 离线 / 私有化检查清单

私有化安装、离线验收与安装包见 `docs/RUNBOOK-PRIVATE-DEPLOY.md`。

- [ ] 新机器安装 PostgreSQL 16（端口 55432）与 Node 22。
- [ ] 创建角色 `k12`、`k12_app`、`k12_content`、`app_runtime`，密码改用强密码。
- [ ] 导入最新 dump，执行 `pnpm gate0:smoke`。
- [ ] 配置 `.env`（数据库连接、会话密钥），不提交到仓库。
- [ ] `pnpm build` 后启动 `pnpm start`，确认 `/api/health` 返回 200。
- [ ] 执行一次 `pnpm db:roundtrip`，确认备份链路可用。
- [ ] 执行 `node infra/scripts/offline-verify.mjs`，确认无外部服务/CDN 依赖。
- [ ] 执行 `pnpm prod:preflight`（公网部署加 `--strict`），确认生产配置、RLS、响应头与备份新鲜度。
- [ ] 记录本次安装的 commit、dump sha256、验收人。

---

## 7. 故障处理

| 现象 | 处理 |
|---|---|
| `pg_restore: error: role "app_runtime" does not exist` | 先在目标集群创建角色，再恢复 |
| 恢复后 RLS 查询报 permission denied | 恢复时不要加 `--no-acl`，或手动重新执行 `infra/db/rls/*.sql` |
| 迁移后表数不是 60 | 检查是否漏跑 `0002` / `0003` 迁移 |
| 升级后诊断异常 | 先恢复升级前 dump，再回退代码 commit，保留 dump 与日志 |
