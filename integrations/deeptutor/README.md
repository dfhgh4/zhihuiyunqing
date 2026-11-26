# DeepTutor 接入补丁

主应用通过 SSO 票据把用户交给 DeepTutor，DeepTutor 保持独立部署；课程、题库、掌握度与学习事件通过签名同步通道交换。

## 0. Windows 源码安装（本机联调用）

```powershell
cd E:\kecheng\DeepTutor
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements/modules/server.txt
.\.venv\Scripts\python.exe -m pip install python-dateutil
.\.venv\Scripts\python.exe -m pip install -e . --no-deps
.\.venv\Scripts\deeptutor.exe init --non-interactive
```

只做联调时，可停用不需要且依赖未安装的模块：

```powershell
$mods = @('audio-overview','books','co-writer','knowledge','mastery','parsing','partners','providers','questions','reading','renderer-manim','research','video-lesson','calendar')
foreach ($m in $mods) { deeptutor module disable $m }
```

启动后端与 Web：

```powershell
# 后端
$env:K12_SSO_SECRET='<与主应用相同>'
$env:K12_SSO_REDIRECT_ORIGINS='http://127.0.0.1:3020'
$env:K12_API_URL='http://127.0.0.1:3000'
$env:K12_SYNC_SECRET='<与主应用 DEEPTUTOR_SYNC_SECRET 相同>'
.\.venv\Scripts\deeptutor.exe serve --port 8010

# Web（另一个终端）
cd web
npm ci --legacy-peer-deps
$env:PORT='3020'; $env:BACKEND_PORT='8010'
$env:NEXT_PUBLIC_API_BASE='http://127.0.0.1:8010'
npm run dev -- -p 3020
```

> 完整功能需要安装 `requirements/full.txt` 并启用相应模块；上述精简模式仅用于联调。

## 1. 复制补丁文件

```text
integrations/deeptutor/sso.py            -> deeptutor/api/routers/sso.py
integrations/deeptutor/k12_sync_router.py -> deeptutor/api/routers/k12_sync.py
integrations/deeptutor/k12_sync/*.py      -> deeptutor/k12_sync/*.py
integrations/deeptutor/web/features/settings/sections/K12SettingsSection.tsx
  -> web/features/settings/sections/K12SettingsSection.tsx
integrations/deeptutor/web/features/settings/navigation/settings-pages.ts
  -> web/features/settings/navigation/settings-pages.ts
integrations/deeptutor/web/components/settings/SettingsPageContent.tsx
  -> web/components/settings/SettingsPageContent.tsx
```

Web 设置页把 `integrations/deeptutor/web/locale-keys.json` 的键合并到
`web/locales/en/app.json` 与 `web/locales/zh/app.json`（其他语言可回退英文）。

## 2. 注册路由

在 `deeptutor/api/main.py` 中，`mount_module_routes(app, _router_loader)` 之后加入：

```python
# K12 main-app SSO: public endpoint that verifies a short-lived ticket.
from deeptutor.api.routers.sso import router as sso_router  # noqa: E402

app.include_router(sso_router, prefix="/api/auth", tags=["auth"])

# K12 read-only curriculum/mastery sync (authenticated, HMAC-signed upstream).
from deeptutor.api.routers.k12_sync import router as k12_sync_router  # noqa: E402

app.include_router(k12_sync_router)
```

## 3. 开启鉴权

在 `data/user/settings/auth.json` 中设置：

```json
{ "enabled": true, "cookie_secure": false }
```

生产环境使用 HTTPS 时把 `cookie_secure` 设为 `true`。

## 4. 环境变量

```env
K12_SSO_SECRET=<与主应用 DEEPTUTOR_SSO_SECRET 相同>
K12_SSO_REDIRECT_ORIGINS=http://127.0.0.1:3020
K12_SSO_ADMIN_EMAILS=
# 多进程/多 worker 时配置共享 jti 重放表；未配置则回退单进程内存表。
K12_SSO_JTI_DB=/var/lib/deeptutor/sso-jti.sqlite3
K12_API_URL=http://127.0.0.1:3000
K12_SYNC_SECRET=<与主应用 DEEPTUTOR_SYNC_SECRET 相同>
K12_SYNC_TIMEOUT_SECONDS=30
K12_ENTITLEMENT_FEATURE=ai_tutor
K12_ENTITLEMENT_FAIL_CLOSED=0
CORS_ORIGINS=http://127.0.0.1:3020
```

`K12_ENTITLEMENT_FAIL_CLOSED=1` 时主应用不可达会拒绝聊天；默认 `0` 为放行，避免主应用抖动阻断 C 端使用。

SSO 首次登录时，如果该账号还没有授权文件，会自动写入部署当前生效的默认 LLM 模型授权；已有授权文件（包括管理员显式清空模型）不会被覆盖。这样新账号不会因“功能未开放”被锁在聊天页外。

启动（避开主应用 3000 端口）：

```bash
deeptutor serve --port 8010
# Web 前端使用 3020 端口，具体以 DeepTutor 的 dev 脚本为准
```

## 5. 同步接口

| 接口 | 说明 |
|---|---|
| `GET /api/k12/status` | 配置、账号绑定、C 端/B 端作用域、剩余权益、缓存状态 |
| `POST /api/k12/sync` | 拉取课程/题库/掌握度快照到用户工作区 `workspace/k12/` |
| `GET /api/k12/entitlements` | 查询当前账号生效权益（个人优先，其次机构） |
| `POST /api/k12/entitlements/consume` | 扣减一次额度；`event_id` 幂等 |
| `POST /api/k12/events` | 回写练习作答；主应用判分、写 attempts、重算掌握度 |
| `POST /api/k12/content` | 回传生成内容；主应用写入 `content_items` 且状态为 `draft` |
| `DELETE /api/k12/users/{username}` | 主应用删除账号时清理 DeepTutor 账号、授权、工作区与绑定（HMAC） |

聊天回合在 `unified_ws` 的 `start_turn` 前调用 `check_chat_entitlement`，额度用尽返回
`error_code=entitlement_exhausted`，前端应提示用户到主应用升级或查看权益。

账号绑定在 SSO 时写入 `data/user/settings/k12_bindings.json`（主应用 `sub/orgId/orgType`）。
同步成功后用户工作区为 `workspace/k12/`：`curriculum.json`（课程/题库）、`content.json`（已发布共享内容）、`mastery.json`、`meta.json`。

## 6. 验证

1. 主应用登录后访问 `/api/deeptutor/sso`，应 302 到：
   `http://127.0.0.1:8010/api/auth/sso?ticket=...&redirect=http://127.0.0.1:3020`
2. DeepTutor 校验票据后应设置 `dt_token` Cookie 并回跳 Web 首页。
3. 重复使用同一票据应返回 401（`exp` 60 秒）。
4. 登录后 `POST /api/k12/sync` 返回知识点与题目数量，且 `workspace/k12/curriculum.json` 落盘。
5. 主应用仓库运行 `node scripts/deeptutor-sync-dt-e2e.mjs`，19 项检查全部通过。
6. 删除联调运行 `node scripts/deeptutor-user-delete-e2e.mjs`，验证资产保护与 DeepTutor 清理。
7. 设置页联调运行 `node scripts/deeptutor-k12-settings-e2e.mjs`，验证「设置 → K12 学习空间」展示作用域、额度、快照与刷新按钮。

删除接口使用 `x-deeptutor-sync-key` 签名（与同步共用 `K12_SYNC_SECRET`），成功后清理
`data/system/auth/users.json`、`data/system/grants/<uid>.json`、`data/users/<uid>` 与
`data/user/settings/k12_bindings.json` 中的账号映射。

## 7. 数据备份

```powershell
# 在 DeepTutor 仓库根目录运行；SQLite 通过在线备份 API 生成一致快照
python E:\kecheng\k12\integrations\deeptutor\backup.py --data-dir data --output backups --keep 7
```

归档包含账号、授权、用户工作区与模型配置（含 API Key），请加密保存到对象存储或离线介质。

## 8. 说明

- DeepTutor 升级后需重新应用本补丁。
- 本补丁的 `sso.py` 会消费票据 `jti`，同一票据重复使用返回 401；当前为单进程内存表，多 worker 部署需换成共享存储。
- `deeptutor/services/auth.py` 的 `decode_token` 需保留“用户记录不存在则拒绝”的校验，确保删除账号后旧 `dt_token` 立即失效（详见工作区已应用的改动；升级上游后需重新合入）。
- 如需在 iframe 内嵌，需 HTTPS + `SameSite=None; Secure`，并确认反向代理保留 `Host`。
- C 端个人生成内容留在 DeepTutor，不自动回传；B 端机构课程内容回传后进入主应用审核队列。
